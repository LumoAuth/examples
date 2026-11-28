// GET /public, for everybody.
export function GET() {
  return Response.json({ message: 'Hello, everybody.' });
}
