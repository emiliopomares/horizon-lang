# Horizon Standard Library & Capability Plugins Reference

## 1. Standardized Built-in & Library Modules (`PascalCase` Modules/Types, `camelCase` Functions/Methods)

> **Migration Note:** v0.1 mixed `PascalCase` (`IO.Console.Log`, `Time.GetTimestamp`), `camelCase` (`setPosition`, `drawLine`), and `snake_case` (`set_text`, `set_child`, `get_uptime`). v0.2 standardizes **all** functions and methods to `camelCase`.

| Module (`from ... import ...`) | Key Types / Sub-objects | Standardized Methods & Functions |
|---|---|---|
| `Horizon.System.IO` | `IO.Console`, `IO.Console.Colors` | `IO.Console.log(text, color=...)`, `IO.readKey(): Future<char>` |
| `Horizon.System.Async` | `Async` | `Async.delay(seconds: float32): Future<void>` |
| `Horizon.System.Time` | `Time` | `Time.getTimestamp(): uint64` |
| `Horizon.System.Random` | `Random` | `Random.uniform(from: float32, to: float32): float32`, `Random.uniformInt(from: int32, to: int32): int32` |
| `Horizon.System.Runtime` | `Runtime` | `Runtime.find(appOrUnitId: string): BaseUnit` |
| `Horizon.System.Id` | `Id`, `struct AppDescriptor` | `Id.getLocalApp(): AppDescriptor`, `Id.getNetworkApps(): [AppDescriptor]` |
| `Horizon.Math` | `Math`, `struct Vec2`, `struct Complex32/64`, `struct Quat32/64` | `Math.PI`, `Math.E`, `Math.sin`, `Math.cos`, `Math.sqrt`, `Math.exp`, `Math.abs`, `Math.pow` |
| `Horizon.Math.Linalg` | `struct Vector`, `struct Matrix`, `struct EigsResult` | `eigs(m: Matrix): EigsResult`; `Matrix.get/set/rows/cols`; `Vector.get/set/size/sort` |
| `Horizon.System.Devices` | `unit Camera` (`stream: outlet Image`) | `Devices.findDevices(): [string]`, `Devices.getCamera(path: string = ""): Camera` |
| `Horizon.Image` | `struct Image`, `unit Resize`, `unit Crop`, `unit Saturation`, `unit Transform` | `Image.load(path: string): Image` |
| `Horizon.UI` | `unit Window`, `unit StackLayout`, `unit FillLayout`, `unit VerticalLayout`, `unit HorizontalLayout`, `unit Video`, `unit Text`, `unit BoundingBox`, `unit Marker`, `unit Slider` | `add(child)`, `setChild(child)`, `setText(s)`, `setLabel(s)`, `setColor(c)`, `setValue(v)`, `getValue()`, `show()`, `hide()` |
| `Horizon.UI2D` | `unit FrameBufferCanvas`, `unit Sprite` | `clear(color)`, `setPixel(x, y, r, g, b)`, `drawLine(...)`, `drawCircle(...)`, `drawPixel(...)`, `setImage(img)`, `setPosition(x, y)`, `setScale(sx, sy)`, `setRotation(deg)` |
| `Horizon.System.ML` | `unit Model`, `unit YoloDecoder`, `unit YoloV8FaceDecoder`, `unit Faiss`, `struct VisionDetection` | `model.mapInput(name)`, `model.mapOutput(name)`, `faiss.search(vec)` |
| `Horizon.System.Piping` | `unit Conduit<T>`, `unit FanOut<T>`, `unit SwitchIn<T>`, `unit SwitchOut<T>` | `setChannel(index: int32)` |
| `Iris.*` | `Iris.App`, `Iris.Device`, `Iris.Display`, `Iris.Permissions`, `Iris.Sensors`, `Iris.Storage`, `Iris.TTS` | MVP hardware platform UI & capability modules |

---

## 2. Capability Plugin Architecture (`plugins/<name>/manifest.json`)

External capabilities are packaged as dual-target plugins so the host can grant, mock, or deny hardware/OS access via CLI flags (`--plugin`, `--load-plugin`, `--exclude-plugin`):

```json
{
  "name": "disk-access-real",
  "namespace": "disk_access",
  "horizonModule": "Horizon.DiskAccess",
  "aliases": ["DiskAccess"],
  "loadByDefault": true,
  "library": "libdisk_access.so",
  "hostBridge": "host.cjs",
  "symbols": {
    "listFiles": {
      "kind": "function",
      "signature": "(dir: string = \".\") -> [string]",
      "params": ["i32", "i32"],
      "result": ["i32"]
    }
  },
  "cpp": {
    "header": "plugins/disk-access-real/disk_access.hpp",
    "includePaths": ["{projectRoot}/plugins/disk-access-real"],
    "linkFlags": "-L\"{projectRoot}/plugins/disk-access-real\" -ldisk_access"
  }
}
```

### Plugin Engineering Rules
1. **Dual-Target Parity:** Every production plugin must supply **both** `cpp` bindings and WASM `hostBridge` (`host.cjs` / native host) bindings so `.hz` apps compile identically to native C++ and `.hzc` WASM.
2. **Non-Blocking Host Bridge:** Any slow I/O or subprocess work in `host.cjs` / C++ must schedule asynchronously onto the event loop (returning `Future<T>` via `.=`) rather than blocking an event-loop worker thread.
3. **Unified WASM Heap Allocator:** Host bridges must allocate WASM strings/buffers by calling the module's exported `__horizon_alloc(size)` function (never advancing an uncoordinated JS `globalHp` pointer).
