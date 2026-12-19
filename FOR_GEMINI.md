# Notes for Gemini (Horizon Stdlib Request from Serpent Engine)

## Requested Stdlib Module: `Horizon.System.Signal`

### Motivation
In Serpent Engine (and general reactive/game code in Horizon), we want to **avoid dual APIs** like `rawButton()` vs `rawButtonPressed()` vs `rawButtonReleased()` (or duplicating every boolean predicate like `isGrounded`, `isColliding`, `action`, etc.).

Instead, edge detection, one-shot latching, and debouncing should be **orthogonal, composable standard-library utilities** in Horizon, usable both:
1. **Imperatively** inside loops / `behavior` states (explicit local or unit-field state, zero hidden call-site magic).
2. **Reactively via dataflow piping (`->`)** (matching the `LinearRamp` / `EaseOut` pattern in `examples/easing_piping_demo.hz`).

### Requested Utilities in `Horizon.System.Signal`
1. **`RisingEdge`** (`struct` + optional `unit` piping wrapper):
   - Tracks `prev: bool = false`.
   - `test(current: bool): bool` — returns `true` only on the `false -> true` transition; updates `prev = current`.
   - `reset()` — resets `prev = false`.
2. **`FallingEdge`**:
   - Tracks `prev: bool = false`.
   - `test(current: bool): bool` — returns `true` only on the `true -> false` transition.
   - `reset()` — resets `prev = false`.
3. **`DoOnce`**:
   - Tracks `fired: bool = false`.
   - `test(condition: bool = true): bool` — returns `true` at most once (when `condition` is `true` and `!fired`), then latches `fired = true` until `reset()`.
   - `reset()` — clears `fired = false`.
4. **`Debounce`**:
   - Tracks cooldown / stability timer (`seconds: float32`).
   - `test(current: bool, dt: float32): bool` — suppresses rapid chatter within `seconds`.
   - `reset()`.

### Example Usage (Serpent Engine Stage Controller)
```horizon
from Serpent import SerpentContext
from Horizon.System.Signal import RisingEdge

unit TitleController {
    behavior(ctx: SerpentContext) {
        state Hold {
            onSkip: RisingEdge = RisingEdge()
            elapsed: float32 = 0.0
            while elapsed < 4.0 {
                dt: float32 .= ctx.waitForNextFrame()
                onSkip.test(ctx.input.rawButton("any")) ? goto FadeOut
                elapsed += dt
            }
            goto FadeOut
        }
    }
}
```
And in dataflow piping (`->`):
```horizon
rawBtn.output -> RisingEdgePipe() -> onSkip
```
