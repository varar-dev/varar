import { steps } from '@varar/varar'

// A second step file, created after the house in its example, so released
// before it. Its gate jams, and the order of the example's release failures
// shows which was released first.
class Gate {
  jammed = false;
  [Symbol.dispose](): void {
    if (this.jammed) throw new Error('the gate jammed')
  }
}

const { stimulus } = steps<{ readonly gate: Gate }>((run) => ({ gate: run.use(new Gate()) }))

stimulus('I plant a garden with a jammed gate', (garden) => {
  garden.gate.jammed = true
})
