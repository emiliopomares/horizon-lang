// ─── Horizon Playground Templates ──────────────────────────────────
const EXAMPLES = {
    hello: `// Hello World and float arithmetic showcase
from Horizon.System import IO

IO.Console.Log("Welcome to the Horizon Playground! 🌅")

val: float32 = 42.5
factor: float32 = 2.0
result: float32 = val * factor

IO.Console.Log("Floating point arithmetic output:")
IO.Console.Log(result)
`,

    bouncer: `// Simple 2D Sprite Bouncer demo
from Horizon.System import IO
from Horizon.System import Async
from Horizon.UI import Window
from Horizon.UI2D import Sprite
from Horizon.Image import Image, Load

unit TennisBall {
    sprite: Sprite = new Sprite()
    posX: float32 = 150.0
    posY: float32 = 150.0
    velX: float32 = 6.0
    velY: float32 = 4.5

    behavior {
        // Load default or uploaded sprite asset
        img: Image = Load("tennis-ball.png")
        this.sprite.set_image(img)
        this.sprite.set_scale(0.15, 0.15)
        
        loop {
            // Update horizontal & vertical positions
            this.posX = this.posX + this.velX
            this.posY = this.posY + this.velY
            this.sprite.set_position(this.posX, this.posY)
            
            // Collision detection at X boundaries
            if (this.posX > 720.0 || this.posX < 80.0) {
                this.velX = -this.velX
                IO.Console.Log("Ping! Bounced off side wall.")
            }
            // Collision detection at Y boundaries
            if (this.posY > 520.0 || this.posY < 80.0) {
                this.velY = -this.velY
                IO.Console.Log("Pong! Bounced off top/bottom.")
            }
            
            await Async.delay(0.016) // Yield for ~60fps
        }
    }
}

unit Main {
    win: Window = new Window("Horizon 2D Sprite Bouncer")
    ball: TennisBall = new TennisBall()

    behavior {
        this.win.root = this.ball.sprite
    }
}

main: Main = new Main()
`,

    physics: `// Dynamic N-Ball Elastic Physics Collision Simulation
from Horizon.System import IO
from Horizon.System import Async
from Horizon.UI import Window
from Horizon.UI2D import Sprite
from Horizon.Image import Image, Load

unit TennisBall {
    sprite: Sprite = new Sprite()
    posX: float32 = 0.0
    posY: float32 = 0.0
    velX: float32 = 0.0
    velY: float32 = 0.0
    rot: float32 = 0.0
    radius: float32 = 28.0

    behavior {
        img: Image = Load("tennis-ball.png")
        this.sprite.set_image(img)
        this.sprite.set_scale(0.15, 0.15)
    }
}

unit Main {
    win: Window = new Window("Horizon N-Ball Physics Collision Demo")
    balls: [TennisBall] = [TennisBall].alloc(5)

    behavior {
        // Initialize position & velocity vectors for 5 active balls
        for (let mut i: int32 = 0; i < 5; i++) {
            balls[i] = new TennisBall()
        }

        this.balls[0].posX = 150.0
        this.balls[0].posY = 150.0
        this.balls[0].velX = 5.0
        this.balls[0].velY = 4.0
        
        this.balls[1].posX = 350.0
        this.balls[1].posY = 200.0
        this.balls[1].velX = -3.5
        this.balls[1].velY = 4.5

        this.balls[2].posX = 550.0
        this.balls[2].posY = 150.0
        this.balls[2].velX = 4.0
        this.balls[2].velY = -3.0

        this.balls[3].posX = 250.0
        this.balls[3].posY = 400.0
        this.balls[3].velX = -4.5
        this.balls[3].velY = -3.5

        this.balls[4].posX = 600.0
        this.balls[4].posY = 450.0
        this.balls[4].velX = 3.0
        this.balls[4].velY = 5.0

        loop {
            // 1. Move and boundary bounce all active balls
            for (let mut i: int32 = 0; i < 5; i++) {
                let curr = this.balls[i]
                curr.posX = curr.posX + curr.velX
                curr.posY = curr.posY + curr.velY
                curr.rot = curr.rot + 0.05

                // Wall collisions (keeping within 800x600 boundaries)
                if (curr.posX < 60.0) {
                    curr.posX = 60.0
                    curr.velX = -curr.velX
                }
                if (curr.posX > 740.0) {
                    curr.posX = 740.0
                    curr.velX = -curr.velX
                }
                if (curr.posY < 60.0) {
                    curr.posY = 60.0
                    curr.velY = -curr.velY
                }
                if (curr.posY > 540.0) {
                    curr.posY = 540.0
                    curr.velY = -curr.velY
                }
            }

            // 2. Perform O(N^2) circle-to-circle collision checks elastically
            for (let mut i: int32 = 0; i < 5; i++) {
                let b1 = this.balls[i]
                for (let mut j: int32 = i + 1; j < 5; j++) {
                    let b2 = this.balls[j]
                    dx: float32 = b2.posX - b1.posX
                    dy: float32 = b2.posY - b1.posY
                    
                    // Collision check using squared distance (minDistSq = 56.0^2 = 3136.0)
                    distSq: float32 = dx * dx + dy * dy
                    if (distSq < 3136.0) {
                        distVal: float64 = Math.sqrt(dx * dx + dy * dy)
                        dist: float32 = distVal
                        
                        if (dist > 0.1) {
                            // Normal vector joining centers
                            nx: float32 = dx / dist
                            ny: float32 = dy / dist
                            
                            // Instant transportation to prevent sticking
                            overlap: float32 = 56.0 - dist
                            pushX: float32 = nx * overlap * 0.5
                            pushY: float32 = ny * overlap * 0.5
                            
                            b1.posX = b1.posX - pushX
                            b1.posY = b1.posY - pushY
                            b2.posX = b2.posX + pushX
                            b2.posY = b2.posY + pushY
                            
                            // Invert speed along the direction of normal (elastic speed exchange)
                            k1: float32 = b1.velX * nx + b1.velY * ny
                            k2: float32 = b2.velX * nx + b2.velY * ny
                            
                            diff: float32 = k1 - k2
                            
                            b1.velX = b1.velX - nx * diff
                            b1.velY = b1.velY - ny * diff
                            b2.velX = b2.velX + nx * diff
                            b2.velY = b2.velY + ny * diff
                            
                            IO.Console.Log("Ping! Collided two balls.")
                        }
                    }
                }
            }

            // 3. Update all sprite positions and rotations
            for (let mut i: int32 = 0; i < 5; i++) {
                let sCurr = this.balls[i]
                sCurr.sprite.set_position(sCurr.posX, sCurr.posY)
                sCurr.sprite.set_rotation(sCurr.rot)
            }

            await Async.delay(0.016)
        }
    }
}

main: Main = new Main()
`,
    slider: `// Interactive Slider Playground Demo
from Horizon.System import IO
from Horizon.System import Async
from Horizon.UI import Window, Slider, Text, VerticalLayout

unit Main {
    win: Window = new Window("Interactive Slider Demo")
    layout: VerticalLayout = new VerticalLayout()
    slider: Slider = new Slider(0.0, 100.0)
    label: Text = new Text("Slider Value: 42.00", 0.1, 0.3)

    // Inlet to receive slider values
    slider_val: inlet float32

    slider_val.onUpdate = (v: float32) {
        this.label.setValue(v)
    }

    behavior {
        this.layout.add(this.slider)
        this.layout.add(this.label)
        this.win.root = this.layout

        // Connect slider output to our inlet
        this.slider_val <- this.slider.output

        // Set initial slider position
        this.slider.setValue(42.0)

        loop {
            await Async.delay(10.0)
        }
    }
}

main: Main = new Main()
`,
    annealer_single: `// Quantum Annealer Simulation & Energy Gap Solver (Single Core)
from Horizon.System import IO
from Horizon.System import Async
from Horizon.System import Random
from Horizon.System import Time
from Horizon.UI import Window, Slider, Text, VerticalLayout, HorizontalLayout
from Horizon.UI2D import FrameBufferCanvas
from Horizon.Math.Linalg import Matrix, Vector, EigsResult, Eigs

unit Solver {
    behavior {
        // Empty behavior for background computations
    }
}

unit Main {
    win: Window = new Window("Quantum Annealing Energy Gap Simulation")
    layout: VerticalLayout = new VerticalLayout()
    topBar: HorizontalLayout = new HorizontalLayout()
    sliderLabel: Text = new Text("Size N (2..3):", 0.02, 0.02)
    slider: Slider = new Slider(2.0, 3.0)
    hLabel: Text = new Text("Field h (0..0.5):", 0.02, 0.02)
    hSlider: Slider = new Slider(0.0, 0.5)
    infoLabel: Text = new Text("Calculating...", 0.02, 0.15)
    timeLabel: Text = new Text("Execution Time: -- ms", 0.02, 0.15)
    canvas: FrameBufferCanvas = new FrameBufferCanvas(800, 420)
    lastN: int32 = 0
    lastH: float32 = -1.0
    J: Matrix = Matrix(9, 9)

    // State fields for persistent solver variables across yield ticks
    solvingStep: int32 = 0
    solvePhase: int32 = 0
    tSeqTotal: uint64 = 0
    M: int32 = 0
    D: int32 = 0
    numSteps: int32 = 60
    Hp: [float32] = [float32].alloc(1)
    eigsData: [float32] = [float32].alloc(1)

    // Inlets to receive values from UI Sliders
    n_val: inlet float32
    h_val: inlet float32

    // State fields for the current slider values (Defaulting slider value to 3.0 to hardwire N=3)
    currentNVal: float32 = 3.0
    currentHVal: float32 = 0.0
    triggerSolve: int32 = 1

    n_val.onUpdate = (v: float32) {
        this.currentNVal = v
        this.triggerSolve = 1
    }

    h_val.onUpdate = (v: float32) {
        this.currentHVal = v
        this.triggerSolve = 1
    }

    behavior {
        this.topBar.add(this.sliderLabel)
        this.topBar.add(this.slider)
        this.topBar.add(this.hLabel)
        this.topBar.add(this.hSlider)
        this.layout.add(this.topBar)
        this.layout.add(this.infoLabel)
        this.layout.add(this.timeLabel)
        this.layout.add(this.canvas)
        this.win.root = this.layout

        // Connect slider outputs to our inlets
        this.n_val <- this.slider.output
        this.h_val <- this.hSlider.output

        // Initialize slider position (Defaulting to 3.0 to hardwire N=3)
        this.slider.setValue(3.0)
        this.hSlider.setValue(0.0)

        loop {
            // 1. Check if we need to start/trigger a solve
            if (this.triggerSolve == 1) {
                this.triggerSolve = 0

                let sliderVal: float32 = this.currentNVal
                
                // Hardwire N to 3 as requested by the user
                let mut N: int32 = 3

                let hVal: float32 = this.currentHVal

                // Recalculate if N or hVal changes
                let mut hasChanged: int32 = 0
                if (N != this.lastN) {
                    hasChanged = 1
                }
                
                let hDiff: float32 = hVal - this.lastH
                let mut hDiffAbs: float32 = hDiff
                if (hDiff < 0.0) {
                    hDiffAbs = 0.0 - hDiff
                }
                if (hDiffAbs > 0.005) {
                    hasChanged = 1
                }

                if (hasChanged == 1) {
                    let mut regeneratedCouplings: int32 = 0
                    if (N != this.lastN) {
                        this.lastN = N
                        regeneratedCouplings = 1
                    }
                    this.lastH = hVal
                
                    this.M = N * N
                    this.D = this.powerOfTwo(this.M)
                    this.numSteps = 60

                    if (regeneratedCouplings == 1) {
                        this.infoLabel.setContent("Generating random couplings J_ij...")
                        // Generate 2D nearest-neighbor couplings J_ij on a torus
                        for (let mut i: int32 = 0; i < this.M; i++) {
                            let col: int32 = i % N
                            let row: int32 = i / N
                            let next_col: int32 = (col + 1) % N
                            let next_row: int32 = (row + 1) % N
                            
                            let right_neighbor: int32 = row * N + next_col
                            let down_neighbor: int32 = next_row * N + col

                            let r1: float32 = Random.Uniform(-1.0, 1.0)
                            let mut val1: float32 = 1.0
                            if (r1 < 0.0) { val1 = -1.0 }
                            this.J.set(i, right_neighbor, val1)
                            this.J.set(right_neighbor, i, val1)

                            let r2: float32 = Random.Uniform(-1.0, 1.0)
                            let mut val2: float32 = 1.0
                            if (r2 < 0.0) { val2 = -1.0 }
                            this.J.set(i, down_neighbor, val2)
                            this.J.set(down_neighbor, i, val2)
                        }
                    }

                    // Compute problem Hamiltonian diagonals using double loop over i and j + h field
                    this.Hp = [float32].alloc(this.D)
                    for (let mut k: int32 = 0; k < this.D; k++) {
                        let mut sum: float32 = 0.0
                        for (let mut i: int32 = 0; i < this.M; i++) {
                            for (let mut j: int32 = i + 1; j < this.M; j++) {
                                let s_i: float32 = this.getSpin(k, i)
                                let s_j: float32 = this.getSpin(k, j)
                                let J_ij: float32 = this.J.get(i, j)
                                sum = sum - J_ij * s_i * s_j
                            }
                        }
                        // Subtract h * sum_i sigma^z_i
                        let mut fieldSum: float32 = 0.0
                        for (let mut i: int32 = 0; i < this.M; i++) {
                            fieldSum = fieldSum + this.getSpin(k, i)
                        }
                        this.Hp[k] = sum - hVal * fieldSum
                    }

                    // Alloc 10 eigenvalues per step output array
                    this.eigsData = [float32].alloc(this.numSteps * 10)

                    // Transition to Progressive Sequential Solve Phase
                    this.infoLabel.setContent("Solving eigenvalues sequentially...")
                    this.timeLabel.setContent("Execution Time: -- ms")
                    this.solvingStep = 0
                    this.tSeqTotal = 0
                    this.solvePhase = 1
                }
            }

            // 2. Progressive Sequential Solve Phase
            if (this.solvePhase == 1) {
                if (this.solvingStep < this.numSteps) {
                    let step_f: float32 = this.solvingStep * 1.0
                    let s: float32 = step_f / 59.0
                    
                    let tStepStart: uint64 = Time.GetTimestamp()
                    this.solveEigsAtStep(this.M, this.D, s, this.Hp, this.solvingStep, this.eigsData)
                    let tStepEnd: uint64 = Time.GetTimestamp()
                    this.tSeqTotal = this.tSeqTotal + (tStepEnd - tStepStart)
                    
                    // Draw the plot progressively up to current step
                    this.drawPlot(this.solvingStep + 1, this.numSteps, this.eigsData)
                    
                    this.solvingStep = this.solvingStep + 1
                    
                    IO.Console.Log("-Repaint-")
                    await Async.delay(0.001)
                } else {
                    // Transition to Full Second Run Phase
                    this.solvePhase = 2
                }
            }

            // 3. Second Computation Run Phase
            if (this.solvePhase == 2) {
                this.infoLabel.setContent("Solving eigenvalues in second run...")
                let tParStart: uint64 = Time.GetTimestamp()
                for (let mut step: int32 = 0; step < this.numSteps; step++) {
                    let step_f: float32 = step * 1.0
                    let s: float32 = step_f / 59.0
                    this.solveEigsAtStep(this.M, this.D, s, this.Hp, step, this.eigsData)
                }
                let tParEnd: uint64 = Time.GetTimestamp()
                let parTime: uint64 = tParEnd - tParStart

                // Update UI text
                this.infoLabel.setContent("2D Torus Simulation Complete. Energy Spectrum plotted!")
                let parTime_f: float32 = parTime * 1.0
                this.timeLabel.setValue(parTime_f)

                // Plot results on canvas at full width
                this.drawPlot(this.numSteps, this.numSteps, this.eigsData)
                
                // Done solving, back to idle!
                this.solvePhase = 0
            }

            // 4. Idle/cooperative sleep
            if (this.solvePhase == 0) {
                await Async.delay(0.1)
            }
        }
    }

    powerOfTwo(exponent: int32): int32 {
        let mut res: int32 = 1
        for (let mut i: int32 = 0; i < exponent; i++) {
            res = res * 2
        }
        return res
    }

    getBit(val: int32, bitIdx: int32): int32 {
        let mut temp: int32 = val
        for (let mut i: int32 = 0; i < bitIdx; i++) {
            temp = temp / 2
        }
        return temp % 2
    }

    flipBit(val: int32, bitIdx: int32): int32 {
        let bit: int32 = this.getBit(val, bitIdx)
        let p2: int32 = this.powerOfTwo(bitIdx)
        if (bit == 1) {
            return val - p2
        } else {
            return val + p2
        }
    }

    getSpin(val: int32, bitIdx: int32): float32 {
        let bit: int32 = this.getBit(val, bitIdx)
        if (bit == 1) {
            return 1.0
        } else {
            return -1.0
        }
    }

    solveEigsAtStep(M: int32, D: int32, s: float32, Hp: [float32], step: int32, eigsData: [float32]): void {
        // Construct instant Hamiltonian matrix H(s) = (1-s)Hm + sHp
        let H: Matrix = Matrix(D, D)
        let oneMinusS: float32 = 1.0 - s
        let negOneMinusS: float32 = 0.0 - oneMinusS

        for (let mut k: int32 = 0; k < D; k++) {
            // Diagonal elements: Hp
            H.set(k, k, s * Hp[k])

            // Off-diagonal elements: Hm (flipping each spin i with correct negative sign)
            for (let mut i: int32 = 0; i < M; i++) {
                let kPrime: int32 = this.flipBit(k, i)
                H.set(k, kPrime, negOneMinusS)
            }
        }

        // Jacobi Diagonalization
        let res: EigsResult = Eigs(H)
        let eigs_vals: Vector = res.values
        eigs_vals.sort()

        let v_size: int32 = eigs_vals.size()
        let E0: float32 = eigs_vals.get(0)
        let mut E1: float32 = eigs_vals.get(1)
        let tolerance: float32 = 0.0001

        for (let mut j: int32 = 1; j < v_size; j++) {
            let E_j: float32 = eigs_vals.get(j)
            if (E_j > E0 + tolerance) {
                E1 = E_j
                j = v_size // break
            }
        }

        // Copy lowest 10 eigenvalues to the flat output array
        for (let mut i: int32 = 0; i < 10; i++) {
            if (i < v_size) {
                let ev: float32 = eigs_vals.get(i)
                eigsData[step * 10 + i] = ev
            }
        }


    }

    drawPlot(numSteps: int32, totalSteps: int32, eigsData: [float32]): void {
        this.canvas.clear("#0f141c")

        // Draw coordinate grid lines
        for (let mut i: int32 = 1; i < 4; i++) {
            let gy: float32 = 50.0 + i * 80.0
            this.canvas.drawLine(50.0, gy, 750.0, gy, "#1e293b", 1.0)
        }
        for (let mut i: int32 = 1; i < 6; i++) {
            let gx: float32 = 50.0 + i * 116.0
            this.canvas.drawLine(gx, 50.0, gx, 370.0, "#1e293b", 1.0)
        }

        // Draw axis borders
        this.canvas.drawLine(50.0, 370.0, 750.0, 370.0, "#475569", 2.0) // Bottom X-axis
        this.canvas.drawLine(50.0, 50.0, 50.0, 370.0, "#475569", 2.0)   // Left Y-axis

        // Determine global bounds for the 10 curves
        let mut minVal: float32 = 9999.0
        let mut maxVal: float32 = -9999.0

        for (let mut step: int32 = 0; step < numSteps; step++) {
            for (let mut e: int32 = 0; e < 10; e++) {
                let val: float32 = eigsData[step * 10 + e]
                if (val < minVal) {
                    minVal = val
                }
                if (val > maxVal) {
                    maxVal = val
                }
            }
        }

        if (maxVal == minVal) {
            maxVal = minVal + 1.0
        }

        let mut denom: float32 = totalSteps * 1.0 - 1.0
        if (denom < 1.0) {
            denom = 1.0
        }

        // Plot 10 curves with distinct compiler-safe colors
        for (let mut e: int32 = 0; e < 10; e++) {
            let mut colStr: string = "#ef4444" // E0 - Red
            if (e == 1) { colStr = "#f97316" }      // E1 - Orange
            else if (e == 2) { colStr = "#f59e0b" } // E2 - Amber
            else if (e == 3) { colStr = "#eab308" } // E3 - Yellow
            else if (e == 4) { colStr = "#84cc16" } // E4 - Lime
            else if (e == 5) { colStr = "#10b981" } // E5 - Emerald
            else if (e == 6) { colStr = "#06b6d4" } // E6 - Cyan
            else if (e == 7) { colStr = "#3b82f6" } // E7 - Blue
            else if (e == 8) { colStr = "#6366f1" } // E8 - Indigo
            else if (e == 9) { colStr = "#8b5cf6" } // E9 - Purple

            let mut prevX: float32 = 50.0
            let val0: float32 = eigsData[0 * 10 + e]
            let mut prevY: float32 = 370.0 - ((val0 - minVal) * 300.0) / (maxVal - minVal)

            for (let mut step: int32 = 1; step < numSteps; step++) {
                let currX: float32 = 50.0 + (step * 700.0) / denom
                let valStep: float32 = eigsData[step * 10 + e]
                let currY: float32 = 370.0 - ((valStep - minVal) * 300.0) / (maxVal - minVal)
                
                this.canvas.drawLine(prevX, prevY, currX, currY, colStr, 2.0)
                
                prevX = currX
                prevY = currY
            }
        }
    }
}

main: Main = new Main()
`,
    annealer_parallel: `// Quantum Annealer Simulation & Energy Gap Solver (Parallel Multicore)
from Horizon.System import IO
from Horizon.System import Async
from Horizon.System import Random
from Horizon.System import Time
from Horizon.UI import Window, Slider, Text, VerticalLayout, HorizontalLayout
from Horizon.UI2D import FrameBufferCanvas
from Horizon.Math.Linalg import Matrix, Vector, EigsResult, Eigs

unit Worker {
    canvas: FrameBufferCanvas = null
    Hp: [float32] = null
    eigsData: [float32] = null
    M: int32 = 0
    D: int32 = 0
    numSteps: int32 = 60
    startStep: int32 = 0
    endStep: int32 = 0
    currentStep: int32 = 0
    solving: int32 = 0

    behavior {
        loop {
            if (this.solving == 1) {
                if (this.currentStep < this.endStep) {
                    let step_f: float32 = this.currentStep * 1.0
                    let s: float32 = step_f / 59.0
                    this.solveEigsAtStep(this.M, this.D, s, this.Hp, this.currentStep, this.eigsData)
                    
                    // Draw the plot progressively up to current step
                    this.drawPlot(this.numSteps, this.numSteps, this.eigsData)
                    
                    this.currentStep = this.currentStep + 1
                    
                    IO.Console.Log("-Repaint-")
                    await Async.delay(0.016)
                } else {
                    this.solving = 0
                }
            } else {
                await Async.delay(0.1)
            }
        }
    }

    powerOfTwo(exponent: int32): int32 {
        let mut res: int32 = 1
        for (let mut i: int32 = 0; i < exponent; i++) {
            res = res * 2
        }
        return res
    }

    getBit(val: int32, bitIdx: int32): int32 {
        let mut temp: int32 = val
        for (let mut i: int32 = 0; i < bitIdx; i++) {
            temp = temp / 2
        }
        return temp % 2
    }

    flipBit(val: int32, bitIdx: int32): int32 {
        let bit: int32 = this.getBit(val, bitIdx)
        let p2: int32 = this.powerOfTwo(bitIdx)
        if (bit == 1) {
            return val - p2
        } else {
            return val + p2
        }
    }

    getSpin(val: int32, bitIdx: int32): float32 {
        let bit: int32 = this.getBit(val, bitIdx)
        if (bit == 1) {
            return 1.0
        } else {
            return -1.0
        }
    }

    solveEigsAtStep(M: int32, D: int32, s: float32, Hp: [float32], step: int32, eigsData: [float32]): void {
        // Construct instant Hamiltonian matrix H(s) = (1-s)Hm + sHp
        let H: Matrix = Matrix(D, D)
        let oneMinusS: float32 = 1.0 - s
        let negOneMinusS: float32 = 0.0 - oneMinusS

        for (let mut k: int32 = 0; k < D; k++) {
            // Diagonal elements: Hp
            H.set(k, k, s * Hp[k])

            // Off-diagonal elements: Hm (flipping each spin i with correct negative sign)
            for (let mut i: int32 = 0; i < M; i++) {
                let kPrime: int32 = this.flipBit(k, i)
                H.set(k, kPrime, negOneMinusS)
            }
        }

        // Jacobi Diagonalization
        let res: EigsResult = Eigs(H)
        let eigs_vals: Vector = res.values
        eigs_vals.sort()

        let v_size: int32 = eigs_vals.size()
        let E0: float32 = eigs_vals.get(0)
        let mut E1: float32 = eigs_vals.get(1)
        let tolerance: float32 = 0.0001

        for (let mut j: int32 = 1; j < v_size; j++) {
            let E_j: float32 = eigs_vals.get(j)
            if (E_j > E0 + tolerance) {
                E1 = E_j
                j = v_size // break
            }
        }

        // Copy lowest 10 eigenvalues to the flat output array
        for (let mut i: int32 = 0; i < 10; i++) {
            if (i < v_size) {
                let ev: float32 = eigs_vals.get(i)
                eigsData[step * 10 + i] = ev
            }
        }


    }

    drawPlot(numSteps: int32, totalSteps: int32, eigsData: [float32]): void {
        this.canvas.clear("#0f141c")

        // Draw coordinate grid lines
        for (let mut i: int32 = 1; i < 4; i++) {
            let gy: float32 = 50.0 + i * 80.0
            this.canvas.drawLine(50.0, gy, 750.0, gy, "#1e293b", 1.0)
        }
        for (let mut i: int32 = 1; i < 6; i++) {
            let gx: float32 = 50.0 + i * 116.0
            this.canvas.drawLine(gx, 50.0, gx, 370.0, "#1e293b", 1.0)
        }

        // Draw axis borders
        this.canvas.drawLine(50.0, 370.0, 750.0, 370.0, "#475569", 2.0) // Bottom X-axis
        this.canvas.drawLine(50.0, 50.0, 50.0, 370.0, "#475569", 2.0)   // Left Y-axis

        // Determine global bounds for the 10 curves
        let mut minVal: float32 = 9999.0
        let mut maxVal: float32 = -9999.0

        for (let mut step: int32 = 0; step < numSteps; step++) {
            for (let mut e: int32 = 0; e < 10; e++) {
                let val: float32 = eigsData[step * 10 + e]
                if (val < minVal) {
                    minVal = val
                }
                if (val > maxVal) {
                    maxVal = val
                }
            }
        }

        if (maxVal == minVal) {
            maxVal = minVal + 1.0
        }

        let mut denom: float32 = totalSteps * 1.0 - 1.0
        if (denom < 1.0) {
            denom = 1.0
        }

        // Plot 10 curves with distinct compiler-safe colors
        for (let mut e: int32 = 0; e < 10; e++) {
            let mut colStr: string = "#ef4444" // E0 - Red
            if (e == 1) { colStr = "#f97316" }      // E1 - Orange
            else if (e == 2) { colStr = "#f59e0b" } // E2 - Amber
            else if (e == 3) { colStr = "#eab308" } // E3 - Yellow
            else if (e == 4) { colStr = "#84cc16" } // E4 - Lime
            else if (e == 5) { colStr = "#10b981" } // E5 - Emerald
            else if (e == 6) { colStr = "#06b6d4" } // E6 - Cyan
            else if (e == 7) { colStr = "#3b82f6" } // E7 - Blue
            else if (e == 8) { colStr = "#6366f1" } // E8 - Indigo
            else if (e == 9) { colStr = "#8b5cf6" } // E9 - Purple

            let mut prevX: float32 = 50.0
            let val0: float32 = eigsData[0 * 10 + e]
            let mut prevY: float32 = 370.0 - ((val0 - minVal) * 300.0) / (maxVal - minVal)

            for (let mut step: int32 = 1; step < numSteps; step++) {
                let currX: float32 = 50.0 + (step * 700.0) / denom
                let valStep: float32 = eigsData[step * 10 + e]
                let currY: float32 = 370.0 - ((valStep - minVal) * 300.0) / (maxVal - minVal)
                
                this.canvas.drawLine(prevX, prevY, currX, currY, colStr, 2.0)
                
                prevX = currX
                prevY = currY
            }
        }
    }
}

unit Main {
    win: Window = new Window("Quantum Annealing Energy Gap Simulation")
    layout: VerticalLayout = new VerticalLayout()
    topBar: HorizontalLayout = new HorizontalLayout()
    sliderLabel: Text = new Text("Size N (2..3):", 0.02, 0.02)
    slider: Slider = new Slider(2.0, 3.0)
    hLabel: Text = new Text("Field h (0..0.5):", 0.02, 0.02)
    hSlider: Slider = new Slider(0.0, 0.5)
    infoLabel: Text = new Text("Calculating...", 0.02, 0.15)
    timeLabel: Text = new Text("Execution Time: -- ms", 0.02, 0.15)
    canvas: FrameBufferCanvas = new FrameBufferCanvas(800, 420)
    lastN: int32 = 0
    lastH: float32 = -1.0
    J: Matrix = Matrix(9, 9)

    // State fields for persistent solver variables across yield ticks
    solvingStep: int32 = 0
    solvePhase: int32 = 0
    tSeqTotal: uint64 = 0
    M: int32 = 0
    D: int32 = 0
    numSteps: int32 = 60
    Hp: [float32] = [float32].alloc(1)
    eigsData: [float32] = [float32].alloc(1)

    // Inlets to receive values from UI Sliders
    n_val: inlet float32
    h_val: inlet float32

    // State fields for the current slider values (Defaulting slider value to 3.0 to hardwire N=3)
    currentNVal: float32 = 3.0
    currentHVal: float32 = 0.0
    triggerSolve: int32 = 1

    w0: Worker = new Worker()
    w1: Worker = new Worker()
    w2: Worker = new Worker()
    w3: Worker = new Worker()

    n_val.onUpdate = (v: float32) {
        this.currentNVal = v
        this.triggerSolve = 1
    }

    h_val.onUpdate = (v: float32) {
        this.currentHVal = v
        this.triggerSolve = 1
    }

    behavior {
        this.topBar.add(this.sliderLabel)
        this.topBar.add(this.slider)
        this.topBar.add(this.hLabel)
        this.topBar.add(this.hSlider)
        this.layout.add(this.topBar)
        this.layout.add(this.infoLabel)
        this.layout.add(this.timeLabel)
        this.layout.add(this.canvas)
        this.win.root = this.layout

        // Connect slider outputs to our inlets
        this.n_val <- this.slider.output
        this.h_val <- this.hSlider.output

        // Initialize slider position (Defaulting to 3.0 to hardwire N=3)
        this.slider.setValue(3.0)
        this.hSlider.setValue(0.0)

        this.w0.canvas = this.canvas
        this.w0.startStep = 0
        this.w0.endStep = 15

        this.w1.canvas = this.canvas
        this.w1.startStep = 15
        this.w1.endStep = 30

        this.w2.canvas = this.canvas
        this.w2.startStep = 30
        this.w2.endStep = 45

        this.w3.canvas = this.canvas
        this.w3.startStep = 45
        this.w3.endStep = 60

        loop {
            // 1. Check if we need to start/trigger a solve
            if (this.triggerSolve == 1) {
                this.triggerSolve = 0

                let sliderVal: float32 = this.currentNVal
                
                // Hardwire N to 3 as requested by the user
                let mut N: int32 = 3

                let hVal: float32 = this.currentHVal

                // Recalculate if N or hVal changes
                let mut hasChanged: int32 = 0
                if (N != this.lastN) {
                    hasChanged = 1
                }
                
                let hDiff: float32 = hVal - this.lastH
                let mut hDiffAbs: float32 = hDiff
                if (hDiff < 0.0) {
                    hDiffAbs = 0.0 - hDiff
                }
                if (hDiffAbs > 0.005) {
                    hasChanged = 1
                }

                if (hasChanged == 1) {
                    let mut regeneratedCouplings: int32 = 0
                    if (N != this.lastN) {
                        this.lastN = N
                        regeneratedCouplings = 1
                    }
                    this.lastH = hVal
                
                    this.M = N * N
                    this.D = this.powerOfTwo(this.M)
                    this.numSteps = 60

                    if (regeneratedCouplings == 1) {
                        this.infoLabel.setContent("Generating random couplings J_ij...")
                        // Generate 2D nearest-neighbor couplings J_ij on a torus
                        for (let mut i: int32 = 0; i < this.M; i++) {
                            let col: int32 = i % N
                            let row: int32 = i / N
                            let next_col: int32 = (col + 1) % N
                            let next_row: int32 = (row + 1) % N
                            
                            let right_neighbor: int32 = row * N + next_col
                            let down_neighbor: int32 = next_row * N + col

                            let r1: float32 = Random.Uniform(-1.0, 1.0)
                            let mut val1: float32 = 1.0
                            if (r1 < 0.0) { val1 = -1.0 }
                            this.J.set(i, right_neighbor, val1)
                            this.J.set(right_neighbor, i, val1)

                            let r2: float32 = Random.Uniform(-1.0, 1.0)
                            let mut val2: float32 = 1.0
                            if (r2 < 0.0) { val2 = -1.0 }
                            this.J.set(i, down_neighbor, val2)
                            this.J.set(down_neighbor, i, val2)
                        }
                    }

                    // Compute problem Hamiltonian diagonals using double loop over i and j + h field
                    this.Hp = [float32].alloc(this.D)
                    for (let mut k: int32 = 0; k < this.D; k++) {
                        let mut sum: float32 = 0.0
                        for (let mut i: int32 = 0; i < this.M; i++) {
                            for (let mut j: int32 = i + 1; j < this.M; j++) {
                                let s_i: float32 = this.getSpin(k, i)
                                let s_j: float32 = this.getSpin(k, j)
                                let J_ij: float32 = this.J.get(i, j)
                                sum = sum - J_ij * s_i * s_j
                            }
                        }
                        // Subtract h * sum_i sigma^z_i
                        let mut fieldSum: float32 = 0.0
                        for (let mut i: int32 = 0; i < this.M; i++) {
                            fieldSum = fieldSum + this.getSpin(k, i)
                        }
                        this.Hp[k] = sum - hVal * fieldSum
                    }

                    // Alloc 10 eigenvalues per step output array
                    this.eigsData = [float32].alloc(this.numSteps * 10)

                    // Inject variables into workers
                    this.w0.Hp = this.Hp
                    this.w0.eigsData = this.eigsData
                    this.w0.M = this.M
                    this.w0.D = this.D

                    this.w1.Hp = this.Hp
                    this.w1.eigsData = this.eigsData
                    this.w1.M = this.M
                    this.w1.D = this.D

                    this.w2.Hp = this.Hp
                    this.w2.eigsData = this.eigsData
                    this.w2.M = this.M
                    this.w2.D = this.D

                    this.w3.Hp = this.Hp
                    this.w3.eigsData = this.eigsData
                    this.w3.M = this.M
                    this.w3.D = this.D

                    // Start the 4 parallel workers!
                    this.infoLabel.setContent("Solving eigenvalues in parallel across multiple cores...")
                    this.timeLabel.setContent("Execution Time: -- ms")
                    this.w0.currentStep = 0
                    this.w0.solving = 1

                    this.w1.currentStep = 15
                    this.w1.solving = 1

                    this.w2.currentStep = 30
                    this.w2.solving = 1

                    this.w3.currentStep = 45
                    this.w3.solving = 1

                    this.tSeqTotal = 0
                    this.solvePhase = 1
                }
            }

            // 2. Progressive Parallel Solve Phase
            if (this.solvePhase == 1) {
                if (this.w0.solving == 0 && this.w1.solving == 0 && this.w2.solving == 0 && this.w3.solving == 0) {
                    // Transition to Full Second Parallel Run Phase
                    this.solvePhase = 2
                } else {
                    await Async.delay(0.05)
                }
            }

            // 3. Second parallel for Run Phase
            if (this.solvePhase == 2) {
                this.infoLabel.setContent("Solving eigenvalues with parallel for...")
                let tParStart: uint64 = Time.GetTimestamp()
                parallel for (let mut step: int32 = 0; step < this.numSteps; step++) {
                    let step_f: float32 = step * 1.0
                    let s: float32 = step_f / 59.0
                    this.solveEigsAtStep(this.M, this.D, s, this.Hp, step, this.eigsData)
                }
                let tParEnd: uint64 = Time.GetTimestamp()
                let parTime: uint64 = tParEnd - tParStart

                // Update UI text
                this.infoLabel.setContent("2D Torus Simulation Complete. Energy Spectrum plotted!")
                let parTime_f: float32 = parTime * 1.0
                this.timeLabel.setValue(parTime_f)

                // Plot results on canvas at full width
                this.drawPlot(this.numSteps, this.numSteps, this.eigsData)
                
                // Done solving, back to idle!
                this.solvePhase = 0
            }

            // 4. Idle/cooperative sleep
            if (this.solvePhase == 0) {
                await Async.delay(0.1)
            }
        }
    }

    powerOfTwo(exponent: int32): int32 {
        let mut res: int32 = 1
        for (let mut i: int32 = 0; i < exponent; i++) {
            res = res * 2
        }
        return res
    }

    getBit(val: int32, bitIdx: int32): int32 {
        let mut temp: int32 = val
        for (let mut i: int32 = 0; i < bitIdx; i++) {
            temp = temp / 2
        }
        return temp % 2
    }

    flipBit(val: int32, bitIdx: int32): int32 {
        let bit: int32 = this.getBit(val, bitIdx)
        let p2: int32 = this.powerOfTwo(bitIdx)
        if (bit == 1) {
            return val - p2
        } else {
            return val + p2
        }
    }

    getSpin(val: int32, bitIdx: int32): float32 {
        let bit: int32 = this.getBit(val, bitIdx)
        if (bit == 1) {
            return 1.0
        } else {
            return -1.0
        }
    }

    solveEigsAtStep(M: int32, D: int32, s: float32, Hp: [float32], step: int32, eigsData: [float32]): void {
        // Construct instant Hamiltonian matrix H(s) = (1-s)Hm + sHp
        let H: Matrix = Matrix(D, D)
        let oneMinusS: float32 = 1.0 - s
        let negOneMinusS: float32 = 0.0 - oneMinusS

        for (let mut k: int32 = 0; k < D; k++) {
            // Diagonal elements: Hp
            H.set(k, k, s * Hp[k])

            // Off-diagonal elements: Hm (flipping each spin i with correct negative sign)
            for (let mut i: int32 = 0; i < M; i++) {
                let kPrime: int32 = this.flipBit(k, i)
                H.set(k, kPrime, negOneMinusS)
            }
        }

        // Jacobi Diagonalization
        let res: EigsResult = Eigs(H)
        let eigs_vals: Vector = res.values
        eigs_vals.sort()

        let v_size: int32 = eigs_vals.size()
        let E0: float32 = eigs_vals.get(0)
        let mut E1: float32 = eigs_vals.get(1)
        let tolerance: float32 = 0.0001

        for (let mut j: int32 = 1; j < v_size; j++) {
            let E_j: float32 = eigs_vals.get(j)
            if (E_j > E0 + tolerance) {
                E1 = E_j
                j = v_size // break
            }
        }

        // Copy lowest 10 eigenvalues to the flat output array
        for (let mut i: int32 = 0; i < 10; i++) {
            if (i < v_size) {
                let ev: float32 = eigs_vals.get(i)
                eigsData[step * 10 + i] = ev
            }
        }


    }

    drawPlot(numSteps: int32, totalSteps: int32, eigsData: [float32]): void {
        this.canvas.clear("#0f141c")

        // Draw coordinate grid lines
        for (let mut i: int32 = 1; i < 4; i++) {
            let gy: float32 = 50.0 + i * 80.0
            this.canvas.drawLine(50.0, gy, 750.0, gy, "#1e293b", 1.0)
        }
        for (let mut i: int32 = 1; i < 6; i++) {
            let gx: float32 = 50.0 + i * 116.0
            this.canvas.drawLine(gx, 50.0, gx, 370.0, "#1e293b", 1.0)
        }

        // Draw axis borders
        this.canvas.drawLine(50.0, 370.0, 750.0, 370.0, "#475569", 2.0) // Bottom X-axis
        this.canvas.drawLine(50.0, 50.0, 50.0, 370.0, "#475569", 2.0)   // Left Y-axis

        // Determine global bounds for the 10 curves
        let mut minVal: float32 = 9999.0
        let mut maxVal: float32 = -9999.0

        for (let mut step: int32 = 0; step < numSteps; step++) {
            for (let mut e: int32 = 0; e < 10; e++) {
                let val: float32 = eigsData[step * 10 + e]
                if (val < minVal) {
                    minVal = val
                }
                if (val > maxVal) {
                    maxVal = val
                }
            }
        }

        if (maxVal == minVal) {
            maxVal = minVal + 1.0
        }

        let mut denom: float32 = totalSteps * 1.0 - 1.0
        if (denom < 1.0) {
            denom = 1.0
        }

        // Plot 10 curves with distinct compiler-safe colors
        for (let mut e: int32 = 0; e < 10; e++) {
            let mut colStr: string = "#ef4444" // E0 - Red
            if (e == 1) { colStr = "#f97316" }      // E1 - Orange
            else if (e == 2) { colStr = "#f59e0b" } // E2 - Amber
            else if (e == 3) { colStr = "#eab308" } // E3 - Yellow
            else if (e == 4) { colStr = "#84cc16" } // E4 - Lime
            else if (e == 5) { colStr = "#10b981" } // E5 - Emerald
            else if (e == 6) { colStr = "#06b6d4" } // E6 - Cyan
            else if (e == 7) { colStr = "#3b82f6" } // E7 - Blue
            else if (e == 8) { colStr = "#6366f1" } // E8 - Indigo
            else if (e == 9) { colStr = "#8b5cf6" } // E9 - Purple

            let mut prevX: float32 = 50.0
            let val0: float32 = eigsData[0 * 10 + e]
            let mut prevY: float32 = 370.0 - ((val0 - minVal) * 300.0) / (maxVal - minVal)

            for (let mut step: int32 = 1; step < numSteps; step++) {
                let currX: float32 = 50.0 + (step * 700.0) / denom
                let valStep: float32 = eigsData[step * 10 + e]
                let currY: float32 = 370.0 - ((valStep - minVal) * 300.0) / (maxVal - minVal)
                
                this.canvas.drawLine(prevX, prevY, currX, currY, colStr, 2.0)
                
                prevX = currX
                prevY = currY
            }
        }
    }
}

main: Main = new Main()
`,
    line: `// Segment-by-segment horizontal line drawing animation
from Horizon.System import IO
from Horizon.System import Async
from Horizon.UI import Window
from Horizon.UI2D import FrameBufferCanvas

unit Main {
    win: Window = new Window("Line Drawing Animation")
    canvas: FrameBufferCanvas = new FrameBufferCanvas(800, 600)

    // Unit fields to persist drawing state across asynchronous yields
    x: float32 = 100.0
    segment_len: float32 = 5.0
    target_x: float32 = 700.0
    y: float32 = 300.0

    behavior {
        IO.Console.Log("Starting piece-by-piece line drawing animation...")
        this.win.root = this.canvas
        
        this.canvas.clear("#0a0e14")
        
        loop {
            if (this.x < this.target_x) {
                let next_x: float32 = this.x + this.segment_len
                // Draw a segment with a vibrant cyan neon color
                this.canvas.drawLine(this.x, this.y, next_x, this.y, "#00ffcc", 3.0)
                this.x = next_x
                
                await Async.delay(0.016) // 16ms delay
            } else {
                IO.Console.Log("Animation finished! Resetting in 2 seconds...")
                await Async.delay(2.0)
                this.canvas.clear("#0a0e14")
                this.x = 100.0
            }
        }
    }
}

main: Main = new Main()
`,

    custom: `// Blank template to design your custom program!
from Horizon.System import IO
from Horizon.System import Async

unit Main {
    behavior {
        IO.Console.Log("Start typing here!")
    }
}

main: Main = new Main()
`
};

// ─── Playgound UI State Management ──────────────────────────────────
class Playground {
    constructor() {
        this.codeEditor = document.getElementById('code-editor');
        this.exampleSelect = document.getElementById('example-select');
        this.runBtn = document.getElementById('run-btn');
        this.stopBtn = document.getElementById('stop-btn');
        this.clearBtn = document.getElementById('clear-btn');
        this.uploadInput = document.getElementById('png-upload');
        this.uploadTrigger = document.getElementById('upload-trigger');
        this.assetsGrid = document.getElementById('assets-grid');
        this.canvas = document.getElementById('playground-canvas');
        this.ctx = this.canvas.getContext('2d');
        this.consoleElement = document.getElementById('playground-console');
        this.canvasStatus = document.getElementById('canvas-status');

        this.uploadedImages = new Map(); // Name -> ImageElement
        this.nextImgId = 100;
        this.imageHandles = new Map(); // ID -> Name
        
        this.currentRunner = null;
        this.isCompiled = false;
        
        this.initEvents();
        this.loadExample('hello');
    }

    initEvents() {
        this.exampleSelect.addEventListener('change', (e) => {
            this.loadExample(e.target.value);
        });

        this.clearBtn.addEventListener('click', () => this.clearConsole());
        this.runBtn.addEventListener('click', () => this.runCode());
        this.stopBtn.addEventListener('click', () => this.stopCode());

        // Asset upload trigger
        this.uploadTrigger.addEventListener('click', () => this.uploadInput.click());
        this.uploadInput.addEventListener('change', (e) => this.handleImageUpload(e));

        // Canvas interaction events for interactive UI controls
        this.canvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));
        this.canvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
        this.canvas.addEventListener('mouseup', (e) => this.handleMouseUp(e));
    }

    handleMouseDown(e) {
        if (!this.currentRunner) return;
        const rect = this.canvas.getBoundingClientRect();
        const mx = (e.clientX - rect.left) * (this.canvas.width / rect.width);
        const my = (e.clientY - rect.top) * (this.canvas.height / rect.height);
        
        for (const slider of this.currentRunner.sliders.values()) {
            const trackY = slider.y + slider.h / 2;
            const isInsideSliderX = mx >= slider.x - 15 && mx <= slider.x + slider.w + 15;
            const isNearTrackY = my >= trackY - 30 && my <= trackY + 30;
            const isInsideSliderBox = mx >= slider.x && mx <= slider.x + slider.w && my >= slider.y && my <= slider.y + slider.h;
            
            if (isInsideSliderX && (isNearTrackY || isInsideSliderBox)) {
                slider.isDragging = true;
                this.updateSliderFromX(slider, mx);
            }
        }
    }

    handleMouseMove(e) {
        if (!this.currentRunner) return;
        const rect = this.canvas.getBoundingClientRect();
        const mx = (e.clientX - rect.left) * (this.canvas.width / rect.width);
        
        for (const slider of this.currentRunner.sliders.values()) {
            if (slider.isDragging) {
                this.updateSliderFromX(slider, mx);
            }
        }
    }

    handleMouseUp(e) {
        if (!this.currentRunner) return;
        for (const slider of this.currentRunner.sliders.values()) {
            slider.isDragging = false;
        }
    }

    updateSliderFromX(slider, mx) {
        if (slider.w <= 0) return;
        let pct = (mx - slider.x) / slider.w;
        if (pct < 0) pct = 0;
        if (pct > 1) pct = 1;
        const val = slider.min + pct * (slider.max - slider.min);
        slider.value = val;

        // Propagate slider value change if dataflow is active!
        if (this.currentRunner && this.currentRunner.memory) {
            const view = new DataView(this.currentRunner.memory.buffer);
            for (const conn of this.currentRunner.connections) {
                if (conn.srcUnitPtr === slider.id && conn.srcFieldOffset === 0) {
                    // Write to destination inlet's memory (which is f32)
                    view.setFloat32(conn.destUnitPtr + conn.destFieldOffset, val, true);
                    
                    // Trigger onUpdate callback if registered!
                    const callbackKey = `${conn.destUnitPtr}_${conn.destFieldOffset}`;
                    const callbackName = this.currentRunner.onUpdateCallbacks.get(callbackKey);
                    if (callbackName) {
                        const exportedFunc = this.currentRunner.instance.exports[callbackName];
                        if (exportedFunc) {
                            exportedFunc(conn.destUnitPtr, val);
                        }
                    }
                }
            }
        }
    }

    loadExample(name) {
        if (EXAMPLES[name]) {
            this.codeEditor.value = EXAMPLES[name];
        }
    }

    log(text, type = 'info') {
        const line = document.createElement('span');
        line.className = `console-line ${type}-line`;
        line.textContent = text;
        this.consoleElement.appendChild(line);
        this.consoleElement.scrollTop = this.consoleElement.scrollHeight;
    }

    clearConsole() {
        this.consoleElement.innerHTML = '';
        this.log('[system] Console cleared.', 'info');
    }

    handleImageUpload(event) {
        const files = event.target.files;
        for (const file of files) {
            if (file.type !== 'image/png') {
                this.log(`[system] File "${file.name}" must be a PNG image!`, 'error');
                continue;
            }

            const reader = new FileReader();
            reader.onload = (e) => {
                const img = new Image();
                img.onload = () => {
                    const handleId = this.nextImgId++;
                    this.uploadedImages.set(file.name, img);
                    this.imageHandles.set(handleId, file.name);

                    // Add visual thumbnail to playground assets area
                    this.addAssetCard(file.name, e.target.result);
                    this.log(`[system] Uploaded asset "${file.name}" as Image Handle #${handleId}`, 'success');
                };
                img.src = e.target.result;
            };
            reader.readAsDataURL(file);
        }
    }

    addAssetCard(name, dataUrl) {
        const card = document.createElement('div');
        card.className = 'asset-card';
        card.dataset.name = name;

        const thumb = document.createElement('img');
        thumb.src = dataUrl;
        thumb.className = 'asset-img-thumb';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'asset-name';
        nameSpan.textContent = name;

        card.appendChild(thumb);
        card.appendChild(nameSpan);
        this.assetsGrid.appendChild(card);
    }

    async runCode() {
        const code = this.codeEditor.value;
        this.log('[system] Compiling code...', 'info');
        this.runBtn.disabled = true;
        this.runBtn.textContent = '⚡ Compiling...';
        
        try {
            const response = await fetch('/api/compile', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code })
            });

            const data = await response.json();
            if (!data.success) {
                this.log(`[compiler] ${data.error}`, 'error');
                this.runBtn.disabled = false;
                this.runBtn.textContent = '▶ Run Code';
                return;
            }

            this.log('[system] Compilation successful!', 'success');
            
            // Hex string back to Uint8Array bytes
            const hex = data.wasm;
            const bytes = new Uint8Array(hex.match(/.{1,2}/g).map(byte => parseInt(byte, 16)));
            
            this.stopCode(); // Stop any active runners
            
            this.currentRunner = new WasmRunner(bytes, this);
            await this.currentRunner.init();
            
            this.runBtn.disabled = false;
            this.runBtn.textContent = '▶ Run Code';
            this.stopBtn.disabled = false;
            this.canvasStatus.className = 'status-indicator status-running';
            this.canvasStatus.textContent = 'Running';

            this.currentRunner.start();
        } catch (err) {
            this.log(`[system] Network/Server Error: ${err.message}`, 'error');
            this.runBtn.disabled = false;
            this.runBtn.textContent = '▶ Run Code';
        }
    }

    stopCode(natural = false) {
        if (this.currentRunner) {
            this.currentRunner.stop();
            this.currentRunner = null;
            if (natural) {
                this.log('[system] Execution completed.', 'info');
            } else {
                this.log('[system] Execution stopped.', 'info');
            }
        }
        this.stopBtn.disabled = true;
        this.canvasStatus.className = 'status-indicator status-idle';
        this.canvasStatus.textContent = 'Idle';
        
        // Reset canvas
        this.ctx.fillStyle = '#0a0e14';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
}

// ─── Browser-Based WASM Co-routine scheduler ────────────────────────
class WasmRunner {
    constructor(wasmBytes, playground) {
        this.wasmBytes = wasmBytes;
        this.playground = playground;
        this.instance = null;
        this.memory = null;
        this.active = false;
        
        // Task scheduling queue
        this.tasks = []; // array of { unitPtr, funcName, pc, state }
        this.nextTaskId = 1;
        this.activeDelays = new Map(); // id -> { endTime, resolved }
        this.currentDelayTaskId = null;
        this.globalHp = 1024; // Simple linear heap pointer starts above static data
        
        this.windows = new Map();
        this.sprites = new Map();
        this.layouts = new Map();
        this.fbcs = new Map();
        this.sliders = new Map();
        this.texts = new Map();
        this.nextUiId = 1;
        this.activeWindow = null;

        // Horizon Collections mappings
        this.collections = new Map();
        this.nextCollectionId = 1;
        this.printBuffer = '';

        // Horizon Linalg mappings
        this.linalgStore = new Map();
        this.nextLinalgId = 1;
        this.printedJ = false;

        // Dataflow mappings
        this.connections = [];
        this.onUpdateCallbacks = new Map();
    }

    async init() {
        const self = this;

        // Custom Host Imports mirroring the C++ runtime bindings
        const imports = {
            horizon_rt: {
                yield: () => {},
                schedule_delay: (seconds) => {
                    const id = self.nextTaskId++;
                    const endTime = performance.now() + (seconds * 1000);
                    self.activeDelays.set(id, { endTime, resolved: false });
                    self.currentDelayTaskId = id;
                    return id;
                },
                check_delay: (id) => {
                    const delay = self.activeDelays.get(id);
                    if (!delay) return 1;
                    if (delay.resolved) return 1;
                    if (performance.now() >= delay.endTime) {
                        delay.resolved = true;
                        return 1;
                    }
                    return 0;
                },
                register_behavior: (unitPtr, namePtr, nameLen) => {
                    const bytes = new Uint8Array(self.memory.buffer, namePtr, nameLen);
                    const funcName = new TextDecoder().decode(bytes);
                    
                    // Push task to cooperative task scheduler
                    self.tasks.push({
                        unitPtr,
                        funcName,
                        pc: 0,
                        state: 'active'
                    });
                },
                kill_unit: (unitPtr) => {
                    self.tasks = self.tasks.filter(t => t.unitPtr !== unitPtr);
                },
                debug_i32: (val) => {
                    self.playground.log(`[debug] ${val}`, 'info');
                },
                grow_memory: (pages) => {
                    self.memory.grow(pages);
                    return 0;
                },
                parallel_for: (start, end, funcIdx, contextPtr) => {
                    const funcName = `_parallel_loop_${funcIdx}`;
                    const numIterations = end - start;
                    if (numIterations <= 0) return;
                    
                    const numCores = navigator.hardwareConcurrency || 4;
                    self.playground.log(`\n[parallel-for] Splitting ${numIterations} iterations across ${numCores} available CPU cores...`, 'info');
                    
                    const func = self.instance.exports[funcName];
                    if (func) {
                        // Group iterations by core/thread slice for simulated parallel scheduling
                        const chunks = Array.from({ length: numCores }, () => []);
                        for (let idx = start; idx < end; idx++) {
                            const coreIdx = Math.floor(((idx - start) / numIterations) * numCores);
                            chunks[coreIdx].push(idx);
                        }
                        
                        // Execute cores sequentially on main thread but log their assignment
                        for (let c = 0; c < numCores; c++) {
                            if (chunks[c].length > 0) {
                                self.playground.log(`  -> Core #${c} assigned range [${chunks[c][0]}..${chunks[c][chunks[c].length - 1]}]`, 'info');
                                for (const idx of chunks[c]) {
                                    func(contextPtr, idx);
                                }
                            }
                        }
                        self.playground.log(`[parallel-for] All ${numIterations} parallel tasks joined.`, 'info');
                    }
                }
            },

            horizon_io: {
                console_log_str: (ptr, len) => {
                    const bytes = new Uint8Array(self.memory.buffer, ptr, len);
                    const s = new TextDecoder().decode(bytes);
                    self.playground.log(self.printBuffer + s, 'stdout');
                    self.printBuffer = '';
                },
                console_log_int: (val) => {
                    self.playground.log(self.printBuffer + val.toString(), 'stdout');
                    self.printBuffer = '';
                },
                console_log_float: (val) => {
                    self.playground.log(self.printBuffer + val.toFixed(4), 'stdout');
                    self.printBuffer = '';
                },
                console_log_bool: (val) => {
                    self.playground.log(self.printBuffer + (val ? 'true' : 'false'), 'stdout');
                    self.printBuffer = '';
                },
                read_key: () => 0,
                print_str: (ptr, len) => {
                    const bytes = new Uint8Array(self.memory.buffer, ptr, len);
                    const s = new TextDecoder().decode(bytes);
                    self.printBuffer += s;
                },
                print_int: (val) => {
                    self.printBuffer += val.toString();
                },
                print_float: (val) => {
                    self.printBuffer += val.toString();
                },
                print_bool: (val) => {
                    self.printBuffer += (val ? 'true' : 'false');
                },
                print_newline: () => {
                    self.playground.log(self.printBuffer, 'stdout');
                    self.printBuffer = '';
                }
            },

            horizon_async: {
                delay: (seconds) => {
                    // Handled inside coroutine schedule_delay loops
                }
            },

            horizon_time: {
                get_timestamp: () => performance.now()
            },

            horizon_random: {
                uniform_int: (from, to) => Math.floor(Math.random() * (to - from + 1)) + from,
                uniform_float: (from, to) => Math.random() * (to - from) + from
            },

            horizon_math: {
                exp: (x) => Math.exp(x),
                sqrt: (x) => Math.sqrt(x),
                sin: (x) => Math.sin(x),
                cos: (x) => Math.cos(x),
                abs: (x) => Math.abs(x),
                floor: (x) => Math.floor(x),
                ceil: (x) => Math.ceil(x),
                pow: (b, e) => Math.pow(b, e)
            },

            horizon_ui: {
                create_window: (titlePtr, titleLen) => {
                    const bytes = new Uint8Array(self.memory.buffer, titlePtr, titleLen);
                    const title = new TextDecoder().decode(bytes);
                    const id = self.nextUiId++;
                    const win = { id, title: title || 'Horizon Canvas', root: null };
                    self.windows.set(id, win);
                    self.activeWindow = win;
                    return id;
                },
                window_set_root: (winId, childId) => {
                    const win = self.windows.get(winId);
                    if (win) win.root = childId;
                },
                layout_create: (layoutType) => {
                    const id = self.nextUiId++;
                    const layout = { id, type: layoutType, children: [] };
                    self.layouts.set(id, layout);
                    return id;
                },
                layout_add: (layoutId, childId) => {
                    const layout = self.layouts.get(layoutId);
                    if (layout) layout.children.push(childId);
                },
                create_slider: (min, max) => {
                    const id = self.nextUiId++;
                    const slider = { id, min, max, value: min, x: 0, y: 0, w: 0, h: 0, isDragging: false };
                    self.sliders.set(id, slider);
                    return id;
                },
                slider_get_value: (sliderId) => {
                    const slider = self.sliders.get(sliderId);
                    return slider ? slider.value : 0.0;
                },
                slider_set_value: (sliderId, val) => {
                    const slider = self.sliders.get(sliderId);
                    if (slider) {
                        slider.value = val;
                        if (slider.value < slider.min) slider.value = slider.min;
                        if (slider.value > slider.max) slider.value = slider.max;
                    }
                },
                create_text: (contentPtr, contentLen, x, y) => {
                    const bytes = new Uint8Array(self.memory.buffer, contentPtr, contentLen === -1 ? 100 : contentLen);
                    let content = '';
                    if (contentLen === -1) {
                        let i = contentPtr;
                        while (self.memory.buffer && new Uint8Array(self.memory.buffer)[i] !== 0) {
                            content += String.fromCharCode(new Uint8Array(self.memory.buffer)[i]);
                            i++;
                        }
                    } else {
                        content = new TextDecoder().decode(bytes);
                    }
                    const id = self.nextUiId++;
                    const textNode = { id, content, x, y };
                    self.texts.set(id, textNode);
                    return id;
                },
                text_set_content: (textId, contentPtr, contentLen) => {
                    const textNode = self.texts.get(textId);
                    if (textNode) {
                        const bytes = new Uint8Array(self.memory.buffer, contentPtr, contentLen === -1 ? 100 : contentLen);
                        let content = '';
                        if (contentLen === -1) {
                            let i = contentPtr;
                            while (self.memory.buffer && new Uint8Array(self.memory.buffer)[i] !== 0) {
                                content += String.fromCharCode(new Uint8Array(self.memory.buffer)[i]);
                                i++;
                            }
                        } else {
                            content = new TextDecoder().decode(bytes);
                        }
                        textNode.content = content;
                    }
                },
                text_set_value: (textId, val) => {
                    const textNode = self.texts.get(textId);
                    if (textNode) {
                        const original = textNode.content || "";
                        const colonIdx = original.indexOf(':');
                        if (colonIdx !== -1) {
                            const prefix = original.substring(0, colonIdx + 1);
                            let suffix = "";
                            if (original.endsWith(" ms")) {
                                suffix = " ms";
                            } else if (original.endsWith("s")) {
                                suffix = "s";
                            }
                            const decimals = prefix.includes("Time") ? 0 : 2;
                            textNode.content = prefix + " " + val.toFixed(decimals) + suffix;
                        } else {
                            textNode.content = "Value: " + val.toFixed(2);
                        }
                    }
                }
            },

            horizon_ui2d: {
                create_sprite: () => {
                    const id = self.nextUiId++;
                    const sprite = { id, image: null, x: 0, y: 0, sx: 1, sy: 1, r: 0 };
                    self.sprites.set(id, sprite);
                    return id;
                },
                sprite_set_image: (spriteId, imageId) => {
                    const sprite = self.sprites.get(spriteId);
                    if (sprite) sprite.image = imageId;
                },
                sprite_set_scale: (spriteId, sx, sy) => {
                    const sprite = self.sprites.get(spriteId);
                    if (sprite) { sprite.sx = sx; sprite.sy = sy; }
                },
                sprite_set_position: (spriteId, x, y) => {
                    const sprite = self.sprites.get(spriteId);
                    if (sprite) { sprite.x = x; sprite.y = y; }
                },
                sprite_set_rotation: (spriteId, r) => {
                    const sprite = self.sprites.get(spriteId);
                    if (sprite) sprite.r = r;
                },
                fbc_create: (w, h) => {
                    const id = self.nextUiId++;
                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    ctx.fillStyle = '#0f141c';
                    ctx.fillRect(0, 0, w, h);
                    self.fbcs.set(id, { id, width: w, height: h, canvas, ctx, sprites: [] });
                    return id;
                },
                fbc_add: (fbcId, spriteId) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (fbc) fbc.sprites.push(spriteId);
                },
                fbc_clear: (fbcId, colorPtr, colorLen) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (fbc) {
                        const len = colorLen === -1 ? 10 : colorLen;
                        const bytes = new Uint8Array(self.memory.buffer, colorPtr, len);
                        let color = '#0f141c';
                        try {
                            const str = new TextDecoder().decode(bytes);
                            color = (colorLen === -1 ? str.split('\0')[0] : str).trim() || '#0f141c';
                        } catch (e) {}



                        fbc.ctx.fillStyle = color;
                        fbc.ctx.fillRect(0, 0, fbc.width, fbc.height);
                    }
                },
                fbc_draw_line: (fbcId, x1, y1, x2, y2, colorPtr, colorLen, thickness) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (fbc) {
                        const len = colorLen === -1 ? 10 : colorLen;
                        const bytes = new Uint8Array(self.memory.buffer, colorPtr, len);
                        let color = '#ffffff';
                        try {
                            const str = new TextDecoder().decode(bytes);
                            color = (colorLen === -1 ? str.split('\0')[0] : str).trim() || '#ffffff';
                        } catch (e) {}



                        fbc.ctx.strokeStyle = color;
                        fbc.ctx.lineWidth = thickness;
                        fbc.ctx.beginPath();
                        fbc.ctx.moveTo(x1, y1);
                        fbc.ctx.lineTo(x2, y2);
                        fbc.ctx.stroke();
                    }
                },
                fbc_draw_circle: (fbcId, cx, cy, r, colorPtr, colorLen, fill) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (fbc) {
                        const len = colorLen === -1 ? 10 : colorLen;
                        const bytes = new Uint8Array(self.memory.buffer, colorPtr, len);
                        let color = '#ffffff';
                        try {
                            const str = new TextDecoder().decode(bytes);
                            color = (colorLen === -1 ? str.split('\0')[0] : str).trim() || '#ffffff';
                        } catch (e) {}
                        fbc.ctx.beginPath();
                        fbc.ctx.arc(cx, cy, r, 0, Math.PI * 2);
                        if (fill) {
                            fbc.ctx.fillStyle = color;
                            fbc.ctx.fill();
                        } else {
                            fbc.ctx.strokeStyle = color;
                            fbc.ctx.lineWidth = 1;
                            fbc.ctx.stroke();
                        }
                    }
                },
                fbc_draw_pixel: (fbcId, x, y, colorPtr, colorLen) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (fbc) {
                        const len = colorLen === -1 ? 10 : colorLen;
                        const bytes = new Uint8Array(self.memory.buffer, colorPtr, len);
                        let color = '#ffffff';
                        try {
                            const str = new TextDecoder().decode(bytes);
                            color = (colorLen === -1 ? str.split('\0')[0] : str).trim() || '#ffffff';
                        } catch (e) {}
                        fbc.ctx.fillStyle = color;
                        fbc.ctx.fillRect(x, y, 1, 1);
                    }
                }
            },

            horizon_image: {
                load: (ptr, len) => {
                    const bytes = new Uint8Array(self.memory.buffer, ptr, len);
                    const path = new TextDecoder().decode(bytes);
                    
                    // Match uploaded assets
                    for (const [handleId, name] of self.playground.imageHandles.entries()) {
                        if (name === path) return handleId;
                    }

                    // Implicit handle if it's our default tennis ball
                    if (path === 'tennis-ball.png') {
                        return 1;
                    }
                    
                    return 0; // Unknown image
                }
            },

            horizon_collections: {
                list_create: (size = 0) => {
                    const id = self.nextCollectionId++;
                    const arr = size > 0 ? Array(size).fill(0) : [];
                    self.collections.set(id, { type: 'list', data: arr });
                    return id;
                },
                list_append: (id, val) => {
                    const list = self.collections.get(id);
                    if (list) list.data.push(val);
                },
                list_get: (id, index) => {
                    const list = self.collections.get(id);
                    return list ? list.data[index] : 0;
                },
                list_set: (id, index, val) => {
                    const list = self.collections.get(id);
                    if (list) list.data[index] = val;
                },
                list_remove_at: (id, index) => {
                    const list = self.collections.get(id);
                    if (list) list.data.splice(index, 1);
                },
                list_remove: (id, val) => {
                    const list = self.collections.get(id);
                    if (list) {
                        const idx = list.data.indexOf(val);
                        if (idx !== -1) list.data.splice(idx, 1);
                    }
                },
                list_contains: (id, val) => {
                    const list = self.collections.get(id);
                    return list ? (list.data.includes(val) ? 1 : 0) : 0;
                },
                list_len: (id) => {
                    const list = self.collections.get(id);
                    return list ? list.data.length : 0;
                },
                list_slice: (id, start, stop, step) => {
                    const list = self.collections.get(id);
                    if (!list) return 0;
                    const n = list.data.length;
                    const res = [];
                    if (step > 0) {
                        if (start === -1000000) start = 0;
                        else if (start < 0) start += n;
                        if (stop === -1000000 || stop === 2147483647) stop = n;
                        else if (stop < 0) stop += n;
                        
                        if (start < 0) start = 0;
                        for (let i = start; i < stop; i += step) {
                            if (i >= 0 && i < n) res.push(list.data[i]);
                        }
                    } else if (step < 0) {
                        if (start === -1000000) start = n - 1;
                        else if (start < 0) start += n;
                        if (stop === -1000000 || stop === 2147483647) stop = -1;
                        else if (stop < 0) stop += n;
                        
                        if (start >= n) start = n - 1;
                        for (let i = start; i > stop; i += step) {
                            if (i >= 0 && i < n) res.push(list.data[i]);
                        }
                    }
                    const newId = self.nextCollectionId++;
                    self.collections.set(newId, { type: 'list', data: res });
                    return newId;
                },
                list_to_string: (id) => {
                    const list = self.collections.get(id);
                    const s = list ? ("[" + list.data.join(", ") + "]") : "[]";
                    const encoder = new TextEncoder();
                    const bytes = encoder.encode(s);
                    const ptr = self.globalHp;
                    const bufferBytes = new Uint8Array(self.memory.buffer);
                    bufferBytes.set(bytes, ptr);
                    bufferBytes[ptr + bytes.length] = 0;
                    self.globalHp += (bytes.length + 1);
                    self.globalHp = (self.globalHp + 3) & ~3;
                    return ptr;
                },
                dict_create: () => {
                    const id = self.nextCollectionId++;
                    self.collections.set(id, { type: 'dict', data: new Map() });
                    return id;
                },
                dict_set: (id, keyPtr, keyLen, val) => {
                    const dict = self.collections.get(id);
                    const key = keyLen === -1 ? (() => {
                        let s = '';
                        const view = new Uint8Array(self.memory.buffer);
                        let i = keyPtr;
                        while (view[i] !== 0) {
                            s += String.fromCharCode(view[i]);
                            i++;
                        }
                        return s;
                    })() : new TextDecoder().decode(new Uint8Array(self.memory.buffer, keyPtr, keyLen));
                    if (dict) dict.data.set(key, val);
                },
                dict_get: (id, keyPtr, keyLen) => {
                    const dict = self.collections.get(id);
                    const key = keyLen === -1 ? (() => {
                        let s = '';
                        const view = new Uint8Array(self.memory.buffer);
                        let i = keyPtr;
                        while (view[i] !== 0) {
                            s += String.fromCharCode(view[i]);
                            i++;
                        }
                        return s;
                    })() : new TextDecoder().decode(new Uint8Array(self.memory.buffer, keyPtr, keyLen));
                    return dict && dict.data.has(key) ? dict.data.get(key) : 0;
                },
                dict_get_default: (id, keyPtr, keyLen, defaultVal) => {
                    const dict = self.collections.get(id);
                    const key = keyLen === -1 ? (() => {
                        let s = '';
                        const view = new Uint8Array(self.memory.buffer);
                        let i = keyPtr;
                        while (view[i] !== 0) {
                            s += String.fromCharCode(view[i]);
                            i++;
                        }
                        return s;
                    })() : new TextDecoder().decode(new Uint8Array(self.memory.buffer, keyPtr, keyLen));
                    return dict && dict.data.has(key) ? dict.data.get(key) : defaultVal;
                },
                dict_remove: (id, keyPtr, keyLen) => {
                    const dict = self.collections.get(id);
                    const key = keyLen === -1 ? (() => {
                        let s = '';
                        const view = new Uint8Array(self.memory.buffer);
                        let i = keyPtr;
                        while (view[i] !== 0) {
                            s += String.fromCharCode(view[i]);
                            i++;
                        }
                        return s;
                    })() : new TextDecoder().decode(new Uint8Array(self.memory.buffer, keyPtr, keyLen));
                    if (dict) dict.data.delete(key);
                },
                dict_to_string: (id) => {
                    const dict = self.collections.get(id);
                    const pairsStr = [];
                    if (dict) {
                        for (const [k, v] of dict.data.entries()) {
                            pairsStr.push(`"${k}": ${v}`);
                        }
                    }
                    const s = "{" + pairsStr.join(", ") + "}";
                    const encoder = new TextEncoder();
                    const bytes = encoder.encode(s);
                    const ptr = self.globalHp;
                    const bufferBytes = new Uint8Array(self.memory.buffer);
                    bufferBytes.set(bytes, ptr);
                    bufferBytes[ptr + bytes.length] = 0;
                    self.globalHp += (bytes.length + 1);
                    self.globalHp = (self.globalHp + 3) & ~3;
                    return ptr;
                },
                print_str_null_terminated: (ptr) => {
                    let s = '';
                    const bytes = new Uint8Array(self.memory.buffer);
                    let i = ptr;
                    while (bytes[i] !== 0) {
                        s += String.fromCharCode(bytes[i]);
                        i++;
                    }
                    self.printBuffer += s;
                }
            },
            horizon_linalg: {
                matrix_create: (rows, cols) => {
                    const id = self.nextLinalgId++;
                    self.linalgStore.set(id, { type: 'matrix', rows, cols, data: Array(rows * cols).fill(0.0) });
                    return id;
                },
                matrix_set: (id, r, c, val) => {
                    const mat = self.linalgStore.get(id);
                    if (mat) mat.data[r * mat.cols + c] = val;
                },
                matrix_get: (id, r, c) => {
                    const mat = self.linalgStore.get(id);
                    return mat ? mat.data[r * mat.cols + c] : 0.0;
                },
                vector_create: (size) => {
                    const id = self.nextLinalgId++;
                    self.linalgStore.set(id, { type: 'vector', size, data: Array(size).fill(0.0) });
                    return id;
                },
                vector_set: (id, idx, val) => {
                    const vec = self.linalgStore.get(id);
                    if (vec) vec.data[idx] = val;
                },
                vector_get: (id, idx) => {
                    const vec = self.linalgStore.get(id);
                    return vec ? vec.data[idx] : 0.0;
                },
                vector_sort: (id) => {
                    const vec = self.linalgStore.get(id);
                    if (vec) vec.data.sort((a, b) => a - b);
                },
                vector_size: (id) => {
                    const vec = self.linalgStore.get(id);
                    return vec ? vec.size : 0;
                },
                eigs: (matrixId) => {
                    const mat = self.linalgStore.get(matrixId);
                    if (!mat) return 0;
                    const n = mat.rows;
                    const A = mat.data.slice();



                    const V = Array(n * n).fill(0.0);
                    for (let i = 0; i < n; i++) V[i * n + i] = 1.0;

                    // Symmetrize A
                    for (let i = 0; i < n; i++) {
                        for (let j = i + 1; j < n; j++) {
                            const val = 0.5 * (A[i * n + j] + A[j * n + i]);
                            A[i * n + j] = val;
                            A[j * n + i] = val;
                        }
                    }

                    const max_sweeps = n > 16 ? 4 : 50;
                    const eps = n > 16 ? 1e-3 : 1e-15;
                    const computeVectors = n <= 16;

                    for (let sweep = 0; sweep < max_sweeps; sweep++) {
                        let sum = 0.0;
                        for (let i = 0; i < n - 1; i++) {
                            for (let j = i + 1; j < n; j++) {
                                sum += Math.abs(A[i * n + j]);
                            }
                        }
                        if (sum < eps) {
                            break; // Converged!
                        }

                        const thresh = (sweep < 3) ? (0.2 * sum / (n * n)) : 0.0;

                        for (let p = 0; p < n; p++) {
                            for (let q = p + 1; q < n; q++) {
                                const apq = A[p * n + q];
                                const abs_apq = Math.abs(apq);
                                if (sweep > 3 && abs_apq < eps) {
                                    A[p * n + q] = 0.0;
                                    A[q * n + p] = 0.0;
                                    continue;
                                }
                                if (abs_apq < thresh) {
                                    continue;
                                }

                                const app = A[p * n + p];
                                const aqq = A[q * n + q];
                                const diff = aqq - app;
                                let t;
                                if (Math.abs(diff) < eps) {
                                    t = (apq > 0) ? 1.0 : -1.0;
                                } else {
                                    const phi = 0.5 * diff / apq;
                                    t = 1.0 / (Math.abs(phi) + Math.sqrt(1.0 + phi * phi));
                                    if (phi < 0.0) t = -t;
                                }

                                const c = 1.0 / Math.sqrt(1.0 + t * t);
                                const s = t * c;
                                const tau = s / (1.0 + c);

                                A[p * n + p] = app - t * apq;
                                A[q * n + q] = aqq + t * apq;
                                A[p * n + q] = 0.0;
                                A[q * n + p] = 0.0;

                                for (let i = 0; i < n; i++) {
                                    if (i !== p && i !== q) {
                                        const aip = A[i * n + p];
                                        const aiq = A[i * n + q];
                                        A[i * n + p] = aip - s * (aiq + tau * aip);
                                        A[p * n + i] = A[i * n + p];
                                        A[i * n + q] = aiq + s * (aip - tau * aiq);
                                        A[q * n + i] = A[i * n + q];
                                    }
                                }

                                if (computeVectors) {
                                    for (let i = 0; i < n; i++) {
                                        const vip = V[i * n + p];
                                        const viq = V[i * n + q];
                                        V[i * n + p] = vip - s * (viq + tau * vip);
                                        V[i * n + q] = viq + s * (vip - tau * viq);
                                    }
                                }
                            }
                        }
                    }

                    const eigs_vals = Array(n);
                    for (let i = 0; i < n; i++) eigs_vals[i] = A[i * n + i];
                    const valsId = self.nextLinalgId++;
                    self.linalgStore.set(valsId, { type: 'vector', size: n, data: eigs_vals });
                    const vectorsId = self.nextLinalgId++;
                    self.linalgStore.set(vectorsId, { type: 'matrix', rows: n, cols: n, data: V });
                    const eigsResId = self.nextLinalgId++;
                    self.linalgStore.set(eigsResId, { type: 'eigs_result', values: valsId, vectors: vectorsId });
                    return eigsResId;
                },
                eigs_res_get_values: (id) => {
                    const res = self.linalgStore.get(id);
                    return res ? res.values : 0;
                },
                eigs_res_get_vectors: (id) => {
                    const res = self.linalgStore.get(id);
                    return res ? res.vectors : 0;
                },
            },

            horizon_dataflow: {
                connect: (srcUnitPtr, srcFieldOffset, destUnitPtr, destFieldOffset) => {
                    self.connections.push({
                        srcUnitPtr,
                        srcFieldOffset,
                        destUnitPtr,
                        destFieldOffset
                    });
                    
                    // Synchronize initial value from source outlet to destination inlet!
                    const view = new DataView(self.memory.buffer);
                    if (self.sliders.has(srcUnitPtr)) {
                        const slider = self.sliders.get(srcUnitPtr);
                        view.setFloat32(destUnitPtr + destFieldOffset, slider.value, true);
                    } else {
                        const val = view.getInt32(srcUnitPtr + srcFieldOffset, true);
                        view.setInt32(destUnitPtr + destFieldOffset, val, true);
                    }
                },
                register_on_update: (unitPtr, fieldOffset, callbackNamePtr, callbackNameLen) => {
                    const bytes = new Uint8Array(self.memory.buffer, callbackNamePtr, callbackNameLen);
                    const callbackName = new TextDecoder().decode(bytes);
                    const key = `${unitPtr}_${fieldOffset}`;
                    self.onUpdateCallbacks.set(key, callbackName);
                },
                set_outlet_value_i32: (unitPtr, fieldOffset, val) => {
                    const view = new DataView(self.memory.buffer);
                    view.setInt32(unitPtr + fieldOffset, val, true);
                    
                    // Propagate to all connected inlets!
                    for (const conn of self.connections) {
                        if (conn.srcUnitPtr === unitPtr && conn.srcFieldOffset === fieldOffset) {
                            // Write to destination inlet's memory!
                            view.setInt32(conn.destUnitPtr + conn.destFieldOffset, val, true);
                            
                            // Trigger onUpdate callback if registered!
                            const callbackKey = `${conn.destUnitPtr}_${conn.destFieldOffset}`;
                            const callbackName = self.onUpdateCallbacks.get(callbackKey);
                            if (callbackName) {
                                const exportedFunc = self.instance.exports[callbackName];
                                if (exportedFunc) {
                                    exportedFunc(conn.destUnitPtr, val);
                                } else {
                                    console.warn(`[dataflow-warning] Callback exported function '${callbackName}' not found on WASM exports`);
                                }
                            }
                        }
                    }
                },
                set_outlet_value_f32: (unitPtr, fieldOffset, val) => {
                    const view = new DataView(self.memory.buffer);
                    view.setFloat32(unitPtr + fieldOffset, val, true);
                    
                    // Propagate to all connected inlets!
                    for (const conn of self.connections) {
                        if (conn.srcUnitPtr === unitPtr && conn.srcFieldOffset === fieldOffset) {
                            // Write to destination inlet's memory!
                            view.setFloat32(conn.destUnitPtr + conn.destFieldOffset, val, true);
                            
                            // Trigger onUpdate callback if registered!
                            const callbackKey = `${conn.destUnitPtr}_${conn.destFieldOffset}`;
                            const callbackName = self.onUpdateCallbacks.get(callbackKey);
                            if (callbackName) {
                                const exportedFunc = self.instance.exports[callbackName];
                                if (exportedFunc) {
                                    exportedFunc(conn.destUnitPtr, val);
                                } else {
                                    console.warn(`[dataflow-warning] Callback exported function '${callbackName}' not found on WASM exports`);
                                }
                            }
                        }
                    }
                }
            }
        };

        const result = await WebAssembly.instantiate(this.wasmBytes, imports);
        this.instance = result.instance;
        this.memory = this.instance.exports.memory;
    }

    start() {
        this.active = true;
        this.startTime = performance.now();
        this.watchdogTimer = setInterval(() => {
            if (!this.active) {
                clearInterval(this.watchdogTimer);
                return;
            }
            const elapsed = (performance.now() - this.startTime) / 1000;
            if (elapsed > 180) { // 3 minutes safety limit
                this.playground.log(`[watchdog] WARNING: Quantum simulation aborted by safety watchdog! Execution exceeded 3 minutes.`, 'error');
                this.playground.stopCode();
                clearInterval(this.watchdogTimer);
            }
        }, 1000);
        
        // Execute constructors (equivalent to _start in WASM)
        if (this.instance.exports._start) {
            this.instance.exports._start();
        }

        // Launch scheduler tick loop and browser canvas drawing loop
        this.tick();
        this.drawLoop();
    }

    stop() {
        this.active = false;
        this.tasks = [];
        this.activeDelays.clear();
        if (this.watchdogTimer) {
            clearInterval(this.watchdogTimer);
            this.watchdogTimer = null;
        }
    }

    // Cooperative coroutine scheduler tick
    tick() {
        if (!this.active) return;

        // 1. Process delayed tasks whose times have elapsed
        const now = performance.now();
        for (const task of this.tasks) {
            if (task.state === 'delayed') {
                const delay = this.activeDelays.get(task.delayTaskId);
                if (!delay || delay.resolved || now >= delay.endTime) {
                    if (delay) delay.resolved = true;
                    task.state = 'active';
                    task.delayTaskId = null;
                }
            }
        }

        let resched = false;
        for (const task of this.tasks) {
            if (task.state === 'active') {
                const wasmFunc = this.instance.exports[task.funcName];
                if (wasmFunc) {
                    try {
                        this.currentDelayTaskId = null;

                        // Invoke behavioral step
                        const nextPc = wasmFunc(task.unitPtr, task.pc);
                        if (nextPc === -1) {
                            task.state = 'done'; // finished
                        } else {
                            task.pc = nextPc; // update state pc
                            if (this.currentDelayTaskId !== null) {
                                task.state = 'delayed';
                                task.delayTaskId = this.currentDelayTaskId;
                            }
                            resched = true;
                        }
                    } catch (err) {
                        this.playground.log(`[runtime] Crash in ${task.funcName}: ${err.message}`, 'error');
                        task.state = 'crashed';
                    }
                }
            }
        }

        // Clean finished behaviors
        this.tasks = this.tasks.filter(t => t.state === 'active' || t.state === 'delayed');

        // Auto-stop when execution completes and no behaviors remain
        if (this.tasks.length === 0) {
            this.playground.stopCode(true);
            return;
        }

        // Tick again on next frame
        setTimeout(() => this.tick(), 16);
    }

    // High fidelity HTML5 canvas graphics drawing engine
    drawLoop() {
        if (!this.active) return;

        const ctx = this.playground.ctx;
        const width = this.playground.canvas.width;
        const height = this.playground.canvas.height;

        // Clear with background color
        ctx.fillStyle = '#0f141c';
        ctx.fillRect(0, 0, width, height);

        // Grid scan lines for cyber-sunset aesthetic
        ctx.strokeStyle = 'rgba(234, 88, 12, 0.04)';
        ctx.lineWidth = 1;
        for (let i = 0; i < width; i += 40) {
            ctx.beginPath();
            ctx.moveTo(i, 0);
            ctx.lineTo(i, height);
            ctx.stroke();
        }
        for (let i = 0; i < height; i += 40) {
            ctx.beginPath();
            ctx.moveTo(0, i);
            ctx.lineTo(width, i);
            ctx.stroke();
        }

        // Render from window root if set, otherwise fallback to all sprites
        if (this.activeWindow && this.activeWindow.root) {
            this.renderComponent(ctx, this.activeWindow.root, 0, 0, width, height);
        } else {
            // Fallback legacy mode
            for (const sprite of this.sprites.values()) {
                this.drawSprite(ctx, sprite);
            }
        }

        requestAnimationFrame(() => this.drawLoop());
    }

    renderComponent(ctx, componentId, x, y, width, height) {
        if (!componentId) return;

        // 1. Is it a Layout?
        if (this.layouts.has(componentId)) {
            const layout = this.layouts.get(componentId);
            const children = layout.children || [];
            if (children.length === 0) return;

            if (layout.type === 0) { // FillLayout
                for (const childId of children) {
                    this.renderComponent(ctx, childId, x, y, width, height);
                }
            } else if (layout.type === 1) { // HorizontalLayout
                const childWidth = width / children.length;
                for (let i = 0; i < children.length; i++) {
                    const cx = x + i * childWidth;
                    this.renderComponent(ctx, children[i], cx, y, childWidth, height);
                }
            } else if (layout.type === 2) { // VerticalLayout
                const childHeight = height / children.length;
                for (let i = 0; i < children.length; i++) {
                    const cy = y + i * childHeight;
                    this.renderComponent(ctx, children[i], x, cy, width, childHeight);
                }
            }
            return;
        }

        // 2. Is it a FrameBufferCanvas?
        if (this.fbcs.has(componentId)) {
            const fbc = this.fbcs.get(componentId);
            // Stretched/fit offscreen canvas into layout slot
            ctx.drawImage(fbc.canvas, x, y, width, height);

            // Draw floating sprites relative to FBC's top-left solved corner
            for (const spriteId of fbc.sprites) {
                const sprite = this.sprites.get(spriteId);
                if (sprite) {
                    ctx.save();
                    ctx.translate(x + sprite.x, y + sprite.y);
                    ctx.rotate(sprite.r);
                    ctx.scale(sprite.sx, sprite.sy);
                    this.drawSpriteAtOrigin(ctx, sprite);
                    ctx.restore();
                }
            }
            return;
        }

        // 3. Is it a direct Sprite?
        if (this.sprites.has(componentId)) {
            const sprite = this.sprites.get(componentId);
            ctx.save();
            ctx.translate(x + sprite.x, y + sprite.y);
            ctx.rotate(sprite.r);
            ctx.scale(sprite.sx, sprite.sy);
            this.drawSpriteAtOrigin(ctx, sprite);
            ctx.restore();
            return;
        }

        // 4. Is it a Slider?
        if (this.sliders.has(componentId)) {
            const slider = this.sliders.get(componentId);
            slider.x = x; slider.y = y; slider.w = width; slider.h = height;

            // Draw background track with rounded corners
            ctx.fillStyle = '#2d3748';
            const trackH = 10;
            const trackY = y + height / 2 - trackH / 2;
            
            ctx.beginPath();
            ctx.roundRect(x, trackY, width, trackH, 5);
            ctx.fill();

            // Draw active track
            let pct = (slider.max > slider.min) ? (slider.value - slider.min) / (slider.max - slider.min) : 0;
            if (pct < 0) pct = 0;
            if (pct > 1) pct = 1;
            const fillW = pct * width;
            ctx.fillStyle = '#f97316'; // Cyber-sunset orange
            
            ctx.beginPath();
            ctx.roundRect(x, trackY, fillW, trackH, 5);
            ctx.fill();

            // Draw thumb handle with modern styling and glow
            const thumbR = 14;
            const thumbX = x + fillW;
            const thumbY = y + height / 2;

            ctx.shadowColor = 'rgba(249, 115, 22, 0.4)';
            ctx.shadowBlur = 10;
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(thumbX, thumbY, thumbR, 0, Math.PI * 2);
            ctx.fill();
            ctx.shadowBlur = 0; // Reset shadow

            ctx.strokeStyle = '#f97316';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(thumbX, thumbY, thumbR, 0, Math.PI * 2);
            ctx.stroke();
            return;
        }

        // 5. Is it a Text?
        if (this.texts.has(componentId)) {
            const txt = this.texts.get(componentId);
            ctx.fillStyle = '#e2e8f0';
            ctx.font = 'bold 24px Inter, sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            // Solve layout coordinates
            const tx = x + txt.x * width;
            const ty = y + txt.y * height;
            ctx.fillText(txt.content, tx, ty);
            return;
        }
    }

    drawSprite(ctx, sprite) {
        ctx.save();
        ctx.translate(sprite.x, sprite.y);
        ctx.rotate(sprite.r);
        ctx.scale(sprite.sx, sprite.sy);
        this.drawSpriteAtOrigin(ctx, sprite);
        ctx.restore();
    }

    drawSpriteAtOrigin(ctx, sprite) {
        let imgElement = null;
        if (sprite.image) {
            const name = this.playground.imageHandles.get(sprite.image);
            if (name) {
                imgElement = this.playground.uploadedImages.get(name);
            }
        }

        if (imgElement) {
            ctx.drawImage(imgElement, -imgElement.width / 2, -imgElement.height / 2);
        } else {
            // Draw a gorgeous tennis ball or fallback
            ctx.shadowBlur = 10;
            ctx.shadowColor = '#ccff00';
            ctx.fillStyle = '#ccff00';
            ctx.beginPath();
            ctx.arc(0, 0, 20, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(-13, 0, 15, -Math.PI / 3, Math.PI / 3);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(13, 0, 15, Math.PI - Math.PI / 3, Math.PI + Math.PI / 3);
            ctx.stroke();
        }
    }
}

// ─── Launch ─────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    window.playground = new Playground();
});
