"""Author facade for var: steps over the pure varar-core engine."""

__version__ = "0.0.0"

from varar.internal import steps
from varar.run_context import RunContext

__all__ = ["steps", "RunContext"]
