/**
 * Books a flight after the person allowed it.
 *
 * 1. `requestBooking` calls `book_flight`. The tool refuses and names the approval that
 *    it needs: this flight, this day, this price.
 * 2. Concierge asks LumoAuth for exactly that approval in the name of the person. The
 *    person gives it on the LumoAuth account page. Concierge cannot.
 * 3. `continueBooking` reads the decision from LumoAuth. After a yes, LumoAuth issues a
 *    token for this one booking, and Concierge calls the tool again with it.
 */
import { lumo, apiPath, actFor, type Delegation } from './lumo.js';
import { DOCS, statusOf, type FlowTracer } from './tracer.js';
import { callTool, type Flight, type ToolAnswer } from './travel.js';

export type BookingStatus = 'waiting' | 'booked' | 'refused' | 'expired' | 'failed';

export interface Booking {
  id: string;
  flight: Flight;
  addToCalendar: boolean;
  status: BookingStatus;
  message: string;
  expiresAt: string | null;
}

interface StoredBooking extends Booking {
  userId: string;
  taskId: string;
  approval: string;
  busy: boolean;
}

/** In memory: a restart forgets the bookings that wait. Keep them in a database in production. */
const bookings = new Map<string, StoredBooking>();

const view = ({ id, flight, addToCalendar, status, message, expiresAt }: StoredBooking): Booking => ({
  id,
  flight,
  addToCalendar,
  status,
  message,
  expiresAt,
});

export async function requestBooking(
  person: Delegation,
  userEmail: string,
  flight: Flight,
  addToCalendar: boolean,
  tracer: FlowTracer,
): Promise<{ booking: Booking } | { refused: ToolAnswer }> {
  const answer = await callTool('book_flight', { flightId: flight.id }, person.token, tracer);
  const approval = answer.authorization_details_hint;
  if (!approval) return { refused: answer };

  // The same question is not asked twice while the first one waits.
  const open = [...bookings.values()].find(
    (b) => b.userId === person.userId && b.approval === approval.identifier && b.status === 'waiting',
  );
  if (open) {
    open.addToCalendar ||= addToCalendar;
    return { booking: view(open) };
  }

  const request = { method: 'POST', url: apiPath('/jit/request') };
  try {
    // LumoAuth takes the email address here. The travel tools check later that the approval
    // and the token of the call name the same person.
    const task = await lumo.jit.createTask({ name: 'Book a flight', type: 'travel', onBehalfOf: userEmail });
    const result = await lumo.jit.requestPermission(approval, {
      taskId: task.taskId,
      justification: `Buy ${flight.carrier} ${flight.flightNumber} to ${flight.destinationCity} on ${flight.date} at ${flight.departureTime} for ${flight.priceUsd} USD.`,
      ttl: 120,
      waitForApproval: false,
    });
    const stored: StoredBooking = {
      id: result.request_id,
      userId: person.userId,
      taskId: task.taskId,
      approval: approval.identifier,
      flight,
      addToCalendar,
      status: 'waiting',
      message: 'Concierge waits for your answer in LumoAuth.',
      expiresAt: typeof result.expires_at === 'string' ? result.expires_at : null,
      busy: false,
    };
    bookings.set(stored.id, stored);
    tracer.record({
      title: 'Concierge asked LumoAuth for your approval',
      state: 'done',
      request,
      status: 201,
      note: `You can allow exactly this: ${approval.identifier}`,
      docsHref: DOCS.jit,
    });
    return { booking: view(stored) };
  } catch (error) {
    tracer.record({
      title: 'LumoAuth did not take the request for an approval',
      state: 'failed',
      request,
      status: statusOf(error),
      error: error instanceof Error ? error.message : String(error),
      docsHref: DOCS.jit,
    });
    throw error;
  }
}

/** Reads the decision and books after a yes. Returns null when the person has no such booking. */
export async function continueBooking(
  id: string,
  userId: string,
  userAccessToken: string,
  tracer: FlowTracer,
): Promise<Booking | null> {
  const booking = bookings.get(id);
  if (!booking || booking.userId !== userId) return null;
  // `busy` keeps a second request of the same page from booking twice.
  if (booking.status !== 'waiting' || booking.busy) return view(booking);
  booking.busy = true;
  try {
    const { status } = await lumo.jit.getRequestStatus(id);
    if (status === 'pending') return view(booking);

    tracer.record({
      title: `LumoAuth says that the request is ${status}`,
      state: status === 'approved' ? 'done' : 'failed',
      request: { method: 'GET', url: apiPath(`/jit/request/${id}/status`) },
      status: 200,
      docsHref: DOCS.jit,
    });
    if (status === 'approved') {
      await book(booking, userAccessToken, tracer);
    } else {
      booking.status = status === 'expired' ? 'expired' : 'refused';
      booking.message =
        status === 'expired'
          ? 'Nobody answered in time, so I did not book the flight.'
          : 'You refused the purchase, so I did not book the flight.';
    }
    // LumoAuth issues no more tokens for a task that ended.
    await lumo.jit.completeTask(booking.taskId).catch(() => undefined);
    return view(booking);
  } finally {
    booking.busy = false;
  }
}

async function book(booking: StoredBooking, userAccessToken: string, tracer: FlowTracer): Promise<void> {
  const { flight } = booking;
  booking.status = 'failed';
  booking.message = 'You allowed the purchase, but the booking failed. Nothing was bought. Ask again.';

  const person = await actFor(userAccessToken, tracer);
  const approvalToken = await lumo.jit.getToken(booking.id);
  const answer = await callTool('book_flight', { flightId: flight.id }, person.token, tracer, approvalToken);
  if (!answer.ok || !answer.booking) return;

  booking.status = 'booked';
  booking.message = `Booked ${flight.carrier} ${flight.flightNumber} on ${flight.date} for ${flight.priceUsd} USD. Confirmation ${answer.booking.pnr}.`;
  if (!booking.addToCalendar) return;
  const event = await callTool(
    'create_calendar_event',
    {
      title: `Flight ${flight.flightNumber} to ${flight.destinationCity}`,
      date: flight.date,
      startTime: flight.departureTime,
      endTime: flight.arrivalTime,
      location: `${flight.origin} to ${flight.destination}`,
    },
    person.token,
    tracer,
  );
  booking.message += event.ok ? ' The flight is in your calendar.' : ' I could not add it to your calendar.';
}
