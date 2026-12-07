import { afterEach } from 'vitest'
import { closeDrivers } from './drivers/index.ts'

afterEach(closeDrivers)
