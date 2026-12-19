# `Horizon.System.Signal`

`Horizon.System.Signal` proporciona utilidades componibles para **detección de flancos**, **disparo único (*one-shot*)** y **antirrebote (*debounce*)**, evitando duplicar APIs de entrada (`rawButton` vs `rawButtonPressed` vs `rawButtonReleased`).

```horizon
from Horizon.System.Signal import RisingEdge, FallingEdge, DoOnce, Debounce
```

---

## Utilidades disponibles

| Tipo | Estado interno | Método `.test(...)` | Comportamiento |
|---|---|---|---|
| `RisingEdge` | `prev: bool = false` | `test(current: bool): bool` | Devuelve `true` solo en la transición `false -> true`. |
| `FallingEdge` | `prev: bool = false` | `test(current: bool): bool` | Devuelve `true` solo en la transición `true -> false`. |
| `DoOnce` | `fired: bool = false` | `test(condition: bool = true): bool` | Devuelve `true` como máximo una vez (cuando `condition` es `true`) hasta llamar a `.reset()`. |
| `Debounce` | `seconds`, `cooldown`, `state` | `test(current: bool, dt: float32): bool` | Suprime rebotes rápidos durante `seconds` segundos. |

Todas incluyen `.reset()` y puertos reactivos `inlet input: bool` y `outlet output: bool`.

---

## Los 3 sabores de uso (y dónde vive el estado)

### 1. Inline en `if` o guarda `?` (sin declarar variable)
Ideal para lógica rápida dentro de bucles y comportamientos:

```horizon
from Horizon.System.Signal import RisingEdge, DoOnce

unit Player {
    hp: int32 = 100
    btnJump: bool = false

    loop {
        if (DoOnce(this.hp < 20)) {
            this.playLowHpAlarm()
        }

        RisingEdge(this.btnJump) ? this.jump()
    }
}
```

**Dónde vive el estado:** el compilador sintetiza un campo privado oculto por punto de llamada en `this` (p. ej. `this.__sig_1: DoOnce`) y desazucara la llamada a `this.__sig_1.test(...)`:
- Cada instancia de `Unit` tiene su propio estado independiente (nunca global compartido).
- El estado se libera automáticamente al hacer `unit.kill()`.
- En estados HSM (`state Hold { ... }`), al reentrar en el estado se resetean automáticamente los *signals* inline de ese estado.
- *Nota:* dentro de un `for i in 0..N` que prueba `N` entradas distintas, un único punto de llamada compartiría el mismo estado; en ese caso usa el **Sabor 2** con una lista `[RisingEdge]`.

---

### 2. Estado explícito (control manual y `.reset()`)
Ideal cuando necesitas resetear manualmente o gestionar colecciones de detectores:

```horizon
from Horizon.System.Signal import RisingEdge

unit TitleController {
    onSkip: RisingEdge = new RisingEdge()

    checkSkip(pressed: bool): bool {
        return this.onSkip.test(pressed)
    }

    restart() {
        this.onSkip.reset()
    }
}
```

---

### 3. Reactivo mediante dataflow piping (`->`)
Cada utilidad es un `unit` con `inlet input: bool` y `outlet output: bool`, compatible directamente con `->` y `.onUpdate` (como `LinearRamp` / `EaseOut`):

```horizon
from Horizon.System.Signal import RisingEdge, DoOnce

unit TitleController {
    skipEdge: RisingEdge = new RisingEdge()
    onlyOnce: DoOnce = new DoOnce()

    constructor() {
        rawBtn.output -> this.skipEdge -> this.onlyOnce

        this.onlyOnce.output.onUpdate = (triggered: bool) {
            triggered ? Console.log("Skipping title!")
        }
    }
}
```

`RisingEdge`, `FallingEdge` y `DoOnce` solo emiten `true` en `output` cuando ocurre el evento (flanco o primer disparo), permitiendo encadenar nodos sin lógica repetitiva.

---

## `Horizon.Math.Easing` — Filtros reactivos de suavizado y *easing*

Para transformar señales continuas (`float32`) con la misma filosofía `inlet -> outlet`:

```horizon
from Horizon.Math.Easing import LinearRamp, SmoothDamp, EaseIn, EaseOut, EaseInOut, EaseBack
```

| Unidad | Parámetro de constructor | Uso |
|---|---|---|
| `LinearRamp(speed = 1.4)` | Velocidad en unidades/seg | Rampa lineal hacia `target` llamando a `.step(dt)` |
| `SmoothDamp(speed = 8.0)` | Factor de amortiguamiento | Lerp exponencial suave hacia `target` con `.step(dt)` |
| `EaseIn(power = 3.0)` | Exponente de curva (`2.0`, `3.0`, ...) | Curva $t^p$ (aceleración suave) |
| `EaseOut(power = 3.0)` | Exponente de curva | Curva $1 - (1 - t)^p$ (frenado suave) |
| `EaseInOut(power = 3.0)` | Exponente de curva | Curva en S simétrica |
| `EaseBack(overshoot = 1.70158)` | Intensidad de *overshoot* | Curva elástica con rebote/sobreimpulso configurable |

Ejemplo de encadenamiento reactivo:
```horizon
ramp: LinearRamp = new LinearRamp(1.6)
bounce: EaseBack = new EaseBack(6.8)
btn.output -> this.ramp -> this.bounce -> sprite.scaleIn
```
