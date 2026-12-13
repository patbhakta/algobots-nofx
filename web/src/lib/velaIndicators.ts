// AlgoBots native Vela indicators — the "Probability — Prediction Markets"
// model (PatB Prob PM, Pine v6 port) as a first-class study: P(Up) line in
// its own pane with the coinflip 0.5 reference, the raw model and P(Next).
import {
  registerNativeIndicator,
  stableSeriesId,
  type InputValue,
  type NativeIndicator,
  type NativeIndicatorContext,
} from '@luxalgo/vela/plugin'

function normCdf(x: number): number {
  const t = 1.0 / (1.0 + 0.2316419 * Math.abs(x))
  const d = 0.3989422804 * Math.exp((-x * x) / 2)
  const p =
    d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return x >= 0 ? 1 - p : p
}

const DAILY_ANCHOR_MS = 22 * 3600000 // 17:00 ET (EST)

function winStartMs(lenMin: number, tms: number) {
  if (lenMin === 1440) {
    const L = 86400000
    return Math.floor((tms - DAILY_ANCHOR_MS) / L) * L + DAILY_ANCHOR_MS
  }
  const L = lenMin * 60000
  return Math.floor(tms / L) * L
}

export function registerAlgoBotsIndicators() {
  registerNativeIndicator({
    type: 'algobots.probpm',
    title: 'Prob PM (Prediction Markets)',
    paneHint: 'new',
    overlay: false,
    multiInstance: true,
    waitsForHistory: true,
    inputsSchema: () => [
      { key: 'windowMinutes', title: 'Window (minutes)', type: 'int', defval: 15, min: 1, max: 1440 },
      { key: 'volHalfLife', title: 'Volatility half-life (bars)', type: 'int', defval: 60, min: 5, max: 500 },
      { key: 'calibrationPrior', title: 'Calibration prior strength', type: 'int', defval: 30, min: 1, max: 200 },
    ],
    defaultInputs: () => ({ windowMinutes: 15, volHalfLife: 60, calibrationPrior: 30 }),
    create: (): NativeIndicator => {
      let ctx: NativeIndicatorContext | null = null
      let winMin = 15
      let volHL = 60
      let kPrior = 30

      const read = (inputs: Record<string, InputValue>) => {
        winMin = Math.max(1, Number(inputs.windowMinutes ?? 15))
        volHL = Math.max(5, Number(inputs.volHalfLife ?? 60))
        kPrior = Math.max(1, Number(inputs.calibrationPrior ?? 30))
      }

      let lastCol = 0

      const compute = () => {
        if (!ctx) return
        const bars = ctx.bars()
        if (bars.length < 2) {
          // the FIRST emit decides which series exist — never emit an empty
          // set; stay 'loading' until real bars arrive via onBars
          ctx.setStatus?.('loading')
          return
        }
        const barSec = Math.max(1, (bars[1].time - bars[0].time) / 1000)
        const barMin = barSec / 60
        const lam = Math.pow(0.5, 1.0 / volHL)
        const NB = 25
        const zN = new Array<number>(NB).fill(0)
        const zRes = new Array<number>(NB).fill(0)
        let start: number | null = null
        let wOpen: number | null = null
        let full = false
        let pendB: number[] = []
        let pendM: number[] = []
        let pendP: number[] = []
        let uuN = 0, uuUp = 0, duN = 0, duUp = 0
        let ev: number | null = null
        const pointsUp: { time: number; value: number | null }[] = []
        const pointsModel: { time: number; value: number | null }[] = []
        const pointsNext: { time: number; value: number | null }[] = []

        for (let i = 0; i < bars.length; i++) {
          const b = bars[i]
          const prevClose = i > 0 ? bars[i - 1].close : null
          const r = prevClose ? Math.log(b.close / prevClose) : null
          if (r !== null) ev = ev === null ? r * r : lam * ev + (1 - lam) * r * r
          const sigMin = ev === null ? null : Math.sqrt(ev / barMin)

          const ws = winStartMs(winMin, b.time)
          if (start === null || ws !== start) {
            // settle the finished window on the previous close (Pine law)
            if (full && wOpen !== null && prevClose !== null) {
              const up = prevClose >= wOpen
              const o = up ? 1.0 : 0.0
              for (let j = 0; j < pendB.length; j++) {
                const bk = pendB[j]
                zN[bk] += 1
                zRes[bk] += o - pendM[j]
              }
              if (lastCol === 1) { uuN++; if (up) uuUp++ }
              else if (lastCol === -1) { duN++; if (up) duUp++ }
              lastCol = up ? 1 : -1
            }
            full = start !== null
            start = ws
            wOpen = b.open
            pendB = []; pendM = []; pendP = []
          }
          const end = ws + winMin * 60000
          const tau = (end - (b.time + barSec * 1000)) / 60000.0
          const d = wOpen ? Math.log(b.close / wOpen) : 0
          const live = tau > 0 && sigMin !== null && sigMin > 0 && winMin * 60 >= barSec
          const z = live && sigMin ? d / (sigMin * Math.sqrt(tau)) : 0.0
          const pm = live ? normCdf(z) : d >= 0 ? 1.0 : 0.0
          const bk = Math.max(0, Math.min(NB - 1, Math.floor((z + 3.0) / 0.25)))
          const corr = live ? zRes[bk] / (zN[bk] + kPrior) : 0.0
          const pc = live ? Math.max(0.001, Math.min(0.999, pm + corr)) : pm
          if (full && tau > 0 && sigMin && sigMin > 0) {
            pendB.push(bk); pendM.push(pm); pendP.push(pc)
          }
          const pUU = (uuUp + 1.0) / (uuN + 2.0)
          const pDU = (duUp + 1.0) / (duN + 2.0)
          const pNext = pc * pUU + (1 - pc) * pDU
          pointsUp.push({ time: b.time, value: live ? pc : null })
          pointsModel.push({ time: b.time, value: live ? pm : null })
          pointsNext.push({ time: b.time, value: live ? pNext : null })
        }

        ctx.emit({
          series: [
            {
              id: stableSeriesId({ instanceId: 'algobots.probpm', kind: 'line', title: 'P(Up)', ordinal: 0 }),
              title: `P(Up) ${winMin}m`,
              paneId: '',
              kind: 'line',
              points: pointsUp,
              style: { color: '#7E57C2', width: 2, lineStyle: 'solid' },
            },
            {
              id: stableSeriesId({ instanceId: 'algobots.probpm', kind: 'line', title: 'Model', ordinal: 1 }),
              title: 'Model',
              paneId: '',
              kind: 'line',
              points: pointsModel,
              style: { color: '#9E9E9E', width: 1, lineStyle: 'solid' },
            },
            {
              id: stableSeriesId({ instanceId: 'algobots.probpm', kind: 'line', title: 'Next', ordinal: 2 }),
              title: 'P(Next)',
              paneId: '',
              kind: 'line',
              points: pointsNext,
              style: { color: '#26a69a', width: 1, lineStyle: 'dashed' },
            },
          ],
          priceLines: [
            {
              id: stableSeriesId({ instanceId: 'algobots.probpm', kind: 'hline', title: 'coinflip', ordinal: 0 }),
              paneId: '',
              price: 0.5,
              lineStyle: 'dashed',
              width: 1,
            },
          ],
        })
      }

      return {
        start: (c, inputs) => {
          ctx = c
          read(inputs)
          compute()
        },
        onBars: compute,
        onViewport: () => {},
        setInputs: (inputs) => {
          read(inputs)
          compute()
        },
        // Lifecycle contract (NativeIndicator): this study is pure compute
        // over bars — nothing to suspend or tear down; resume re-emits.
        suspend: () => {},
        resume: () => compute(),
        stop: () => {},
      }
    },
  })
}
