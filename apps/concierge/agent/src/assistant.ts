/**
 * Decides what to do with a message: a model on the OpenAI Agents SDK, or a small
 * fixed plan when no model is set. Both use the same three actions, and neither can
 * buy anything. A booking starts with a refusal and waits for the person.
 */
import OpenAI from 'openai';
import { Agent, OpenAIResponsesModel, run, setTracingDisabled, tool } from '@openai/agents';
import { z } from 'zod';
import { requestBooking, type Booking } from './bookings.js';
import { DOCS, type FlowTracer } from './tracer.js';
import { lumo, apiPath, type Delegation } from './lumo.js';
import { callTool, type CalendarEvent, type Flight, type ToolAnswer } from './travel.js';

const MODEL = process.env.OPENAI_MODEL || 'gpt-6-luna';
const BASE_URL = process.env.OPENAI_BASE_URL || undefined;
const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY, baseURL: BASE_URL, timeout: 600_000 })
  : null;

// The SDK would send a copy of every run, tool results included, to OpenAI.
setTracingDisabled(true);

export interface Turn {
  reply: string;
  events: CalendarEvent[];
  flights: Flight[];
  bookings: Booking[];
  linkUrl: string | null;
}

/** The actions of one message, and what they brought. */
class Actions {
  readonly turn: Turn = { reply: '', events: [], flights: [], bookings: [], linkUrl: null };

  constructor(
    private readonly person: Delegation,
    private readonly userEmail: string,
    private readonly tracer: FlowTracer,
  ) {}

  async readCalendar(day?: string): Promise<ToolAnswer> {
    const answer = await callTool('list_calendar_events', day ? { day } : {}, this.person.token, this.tracer);
    if (answer.events) this.turn.events = answer.events;
    return this.noted(answer);
  }

  async searchFlights(destination?: string, day?: string): Promise<ToolAnswer> {
    const args = { ...(destination ? { destination } : {}), ...(day ? { day } : {}) };
    const answer = await callTool('search_flights', args, this.person.token, this.tracer);
    if (answer.flights) this.turn.flights = answer.flights;
    return this.noted(answer);
  }

  /** Never books by itself: the result is a booking that waits for the person, or a refusal. */
  async book(flightId: string, addToCalendar: boolean): Promise<{ booking: Booking } | { refused: ToolAnswer }> {
    let flights = this.turn.flights;
    if (!flights.some((f) => matches(f, flightId))) {
      const all = await callTool('search_flights', {}, this.person.token, this.tracer);
      if (!all.ok) return { refused: this.noted(all) };
      flights = all.flights ?? [];
    }
    const flight = flights.find((f) => matches(f, flightId));
    if (!flight) return { refused: { ok: false, error: 'flight_not_found', message: `There is no flight ${flightId}.` } };
    const result = await requestBooking(this.person, this.userEmail, flight, addToCalendar, this.tracer);
    if ('booking' in result && !this.turn.bookings.some((b) => b.id === result.booking.id)) {
      this.turn.bookings.push(result.booking);
    }
    if ('refused' in result) this.noted(result.refused);
    return result;
  }

  private noted(answer: ToolAnswer): ToolAnswer {
    if (answer.linkUrl) this.turn.linkUrl = answer.linkUrl;
    return answer;
  }
}

const matches = (flight: Flight, id: string) => flight.id === id || flight.flightNumber === id;

export async function answer(
  message: string,
  person: Delegation,
  userEmail: string,
  tracer: FlowTracer,
): Promise<Turn> {
  const actions = new Actions(person, userEmail, tracer);
  actions.turn.reply = openai
    ? await askModel(openai, message, actions, tracer)
    : await followPlan(message.toLowerCase(), actions);
  return actions.turn;
}

// --- With a model ------------------------------------------------------------

const INSTRUCTIONS = `You are Concierge, a travel assistant. Use the tools; never invent flights or events.
The tools take the name of a weekday. Never ask for a date or for a confirmation.
To buy a ticket, call book_flight with the flight number. Search first only if you do not know it.
book_flight does not finish the purchase: the person must allow it in LumoAuth. Say that you wait for that.
Never say that a flight is booked. Answer in at most three short sentences, without Markdown.`;

async function askModel(client: OpenAI, message: string, actions: Actions, tracer: FlowTracer): Promise<string> {
  const tools = [
    tool({
      name: 'read_calendar',
      description: 'Reads the calendar of the person for one day.',
      parameters: z.object({ day: z.string().describe('For example Friday') }),
      execute: async ({ day }) => {
        const { ok, message: reason, events } = await actions.readCalendar(day);
        return JSON.stringify(ok ? events?.map((e) => `${e.startTime}-${e.endTime} ${e.title}`) : reason);
      },
    }),
    tool({
      name: 'search_flights',
      description: 'Finds flights to a city on a day.',
      parameters: z.object({ destination: z.string(), day: z.string().describe('For example Friday') }),
      execute: async ({ destination, day }) => {
        const { ok, message: reason, flights } = await actions.searchFlights(destination, day);
        return JSON.stringify(
          ok ? flights?.map((f) => `${f.flightNumber}: ${f.carrier} at ${f.departureTime}, ${f.priceUsd} USD`) : reason,
        );
      },
    }),
    tool({
      name: 'book_flight',
      description: 'Asks the person to allow the purchase of one flight.',
      parameters: z.object({
        flightNumber: z.string().describe('For example TP-204'),
        addToCalendar: z.boolean(),
      }),
      execute: async ({ flightNumber, addToCalendar }) => {
        const result = await actions.book(flightNumber, addToCalendar);
        return 'booking' in result
          ? 'Not booked yet. The person must allow it in LumoAuth first.'
          : `Refused: ${result.refused.message}`;
      },
    }),
  ];
  const agent = new Agent({
    name: 'Concierge',
    instructions: INSTRUCTIONS,
    model: new OpenAIResponsesModel(client, MODEL),
    tools,
  });
  const result = await run(agent, message, { maxTurns: 8 });
  await reportTokens(result.state.usage.totalTokens, tracer);
  return String(result.finalOutput ?? '').trim() || 'I have no answer to that.';
}

/** Counts the tokens of the model against the daily budget of Concierge in LumoAuth. */
async function reportTokens(tokens: number, tracer: FlowTracer): Promise<void> {
  if (tokens <= 0) return;
  const { budget } = await lumo.reportUsage({ tokens });
  tracer.record({
    title: 'Concierge reported the tokens that the model used',
    state: 'done',
    request: { method: 'POST', url: apiPath('/agents/me/usage') },
    status: 200,
    note: `${tokens} tokens for this message, ${budget.tokens_used_today ?? 0} of ${budget.max_tokens_per_day ?? 'unlimited'} today.`,
    docsHref: DOCS.budgets,
  });
}

// --- Without a model ---------------------------------------------------------

const CITIES = ['Lisbon', 'Zurich'];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Looks for a few words in the message. Enough for the walkthrough, and the same calls as above. */
async function followPlan(text: string, actions: Actions): Promise<string> {
  const city = CITIES.find((name) => text.includes(name.toLowerCase()));
  const day = DAYS.find((name) => text.includes(name.toLowerCase()));
  const flightNumber = text.match(/\b[a-z]{2}-\d{3}\b/)?.[0].toUpperCase();
  const wantsBooking = /\b(book|buy)\b/.test(text);
  const said: string[] = [];

  if (text.includes('calendar') || wantsBooking) {
    const { ok, message, events = [] } = await actions.readCalendar(day);
    if (!ok) return String(message);
    said.push(
      events.length > 0
        ? `In your calendar: ${events.map((e) => `${e.title} (${e.startTime} to ${e.endTime})`).join(', ')}.`
        : 'Your calendar is free.',
    );
  }
  if (!wantsBooking && !city) {
    return said.join(' ') || 'I can read your calendar, find flights to Lisbon or Zurich, and book one.';
  }

  if (city) {
    const { ok, message, flights = [] } = await actions.searchFlights(city, day);
    if (!ok) return String(message);
    if (flights.length === 0) return `I found no flights to ${city}${day ? ` on ${day}` : ''}.`;
    if (!wantsBooking) return `${said.join(' ')} I found ${flights.length} flight(s) to ${city}.`.trim();
  }
  const wanted = flightNumber ?? actions.turn.flights[0]?.flightNumber;
  if (!wanted) return 'Which flight? Tell me the city or the flight number.';

  const result = await actions.book(wanted, text.includes('calendar'));
  if ('refused' in result) return result.refused.message ?? 'I could not ask for the booking.';
  const { flight } = result.booking;
  said.push(
    `${flight.carrier} ${flight.flightNumber} to ${flight.destinationCity} costs ${flight.priceUsd} USD. I book it when you allow it in LumoAuth.`,
  );
  return said.join(' ');
}
