import { parseStrategyId, type Price18, type PriceTick, type Strategy } from "../domain.js";
import { actions, DEFAULT_ORDER, positionFor, priceMetric, type OrderConfig } from "./common.js";

export interface BreakoutConfig extends OrderConfig {
  channel: number;
  exitChannel: number;
  shortWindow: number;
  longWindow: number;
  expansion: number;
  trailBps: number;
}

interface BreakoutState {
  history: readonly PriceTick[];
  extreme: Price18 | null;
}

function channel(ticks: readonly PriceTick[]) {
  const highs = ticks.map(t => t.high ?? t.price);
  const lows = ticks.map(t => t.low ?? t.price);
  return {
    high: highs.reduce((a, b) => a > b ? a : b),
    low: lows.reduce((a, b) => a < b ? a : b),
  };
}

function realizedBps(ticks: readonly PriceTick[], window: number) {
  const sample = ticks.slice(-window - 1);
  let squares = 0;
  for (let i = 1; i < sample.length; i++) {
    const change = Math.log(Number(sample[i]!.price) / Number(sample[i - 1]!.price));
    squares += change * change;
  }
  return 10_000 * Math.sqrt(squares / window);
}

export function createBreakoutStrategy(options: Partial<BreakoutConfig> & Pick<OrderConfig, "market">): Strategy<BreakoutState> {
  const config = {
    ...DEFAULT_ORDER, channel: 20, exitChannel: 10, shortWindow: 5, longWindow: 20,
    expansion: 1.4, trailBps: 40, ...options,
  };
  const warmup = Math.max(config.channel, config.longWindow);
  return {
    id: parseStrategyId("breakout"),
    name: "Volatility Breakout",
    needs: { spot: false, perp: false },
    init: () => ({ history: [], extreme: null }),
    decide(prev, obs, limits) {
      const px = obs.tick.price;
      const pos = positionFor(obs, config.market);
      const long = pos?.side === "long";
      const prior = prev.extreme ?? pos?.entryPrice ?? px;
      const extreme = (long ? px > prior : px < prior) ? px : prior;
      const history = [...prev.history, obs.tick];
      const state = { history: history.slice(-warmup), extreme: pos ? extreme : null };
      const ready = prev.history.length >= warmup;
      const fast = ready ? realizedBps(history, config.shortWindow) : 0;
      const slow = ready ? realizedBps(history, config.longWindow) : 0;
      const metrics = ready
        ? `px=${priceMetric(px)} vol=${fast.toFixed(2)}/${slow.toFixed(2)}bps k=${config.expansion}`
        : `warmup ${history.length}/${warmup + 1} px=${priceMetric(px)}`;
      const { gate, close, hold, open } = actions(state, obs, config, limits, metrics);
      const gated = gate();
      if (gated) return gated;
      if (pos) {
        const retreat = long ? extreme - px : px - extreme;
        if (retreat * 10_000n >= extreme * BigInt(config.trailBps)) return close(pos, "trailing stop");
        if (prev.history.length >= config.exitChannel) {
          const exit = channel(prev.history.slice(-config.exitChannel));
          if (long ? px < exit.low : px > exit.high) return close(pos, "opposite channel");
        }
        return hold(`hold ${pos.side}`);
      }
      if (!ready) return hold("flat");
      const entry = channel(prev.history.slice(-config.channel));
      if (slow === 0 || fast < config.expansion * slow) return hold("no volatility expansion");
      if (px > entry.high) return open("long", `break above ${priceMetric(entry.high)}`);
      if (px < entry.low) return open("short", `break below ${priceMetric(entry.low)}`);
      return hold("inside channel");
    },
  };
}
