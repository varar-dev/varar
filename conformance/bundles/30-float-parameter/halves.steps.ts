import { steps } from '@varar/varar'

// The built-in {float}: a whole number, a negative fraction and an exponent
// all match it, and arrive as numbers. Every port has had to define it the
// reference's way — Rust and Go once lacked it (#187).
const { sensor } = steps()

sensor('Half of {float} is {float}.', (_state, x: number) => [x, x / 2])
