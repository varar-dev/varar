import schema from '../../../../../conformance/config/varar.config.schema.json?raw'

export function GET(): Response {
  return new Response(schema, {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}
