import { Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceArea, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { usd, xlmPrice } from "@/stage/money";
import type { PricePoint } from "./use-console";
import { clockTime } from "./words";

const CONFIG = {
  worth: { label: "Account", color: "var(--chart-1)" },
  price: { label: "XLM", color: "var(--chart-1)" },
} satisfies ChartConfig;

const SYNC = "account";
const MARGIN = { top: 8, right: 0, bottom: 0, left: 0 };

interface Span {
  readonly from: number;
  to: number;
}

/** Stretches of time when the price followed a script. */
function scripted(points: readonly PricePoint[]): Span[] {
  const spans: Span[] = [];
  points.forEach(({ at, scenario }, i) => {
    if (!scenario) return;
    if (points[i - 1]?.scenario) spans.at(-1)!.to = at;
    else spans.push({ from: at, to: at });
  });
  return spans;
}

const time = <XAxis dataKey="at" type="number" domain={["dataMin", "dataMax"]} tickFormatter={clockTime} tickLine={false} axisLine={false} minTickGap={48} />;
const grid = <CartesianGrid vertical={false} />;
const tooltip = (format: (value: number) => string) => (
  <ChartTooltip
    content={
      <ChartTooltipContent
        labelFormatter={(_, rows) => clockTime(Number(rows[0]?.payload?.at ?? 0))}
        formatter={(value) => <b className="tabular-nums">{format(Number(value))}</b>}
      />
    }
  />
);

export default function PriceCharts({ points }: { readonly points: readonly PricePoint[] }) {
  const data = [...points];
  return (
    <div className="flex flex-col gap-6">
      <figure>
        <figcaption className="mb-2 text-sm text-muted-foreground">What the account is worth</figcaption>
        <ChartContainer config={CONFIG} className="aspect-auto h-40 w-full">
          <LineChart data={data} syncId={SYNC} margin={MARGIN}>
            {grid}
            {time}
            <YAxis width={64} tickCount={3} tickLine={false} axisLine={false} domain={["auto", "auto"]} tickFormatter={usd} />
            {tooltip(usd)}
            <Line dataKey="worth" stroke="var(--color-worth)" strokeWidth={3} dot={false} isAnimationActive={false} />
          </LineChart>
        </ChartContainer>
      </figure>
      <figure>
        <figcaption className="mb-2 text-sm text-muted-foreground">
          The price of XLM. Shaded where it follows a script.
        </figcaption>
        <ChartContainer config={CONFIG} className="aspect-auto h-40 w-full">
          <AreaChart data={data} syncId={SYNC} margin={MARGIN}>
            {grid}
            {time}
            <YAxis width={64} tickCount={3} tickLine={false} axisLine={false} domain={["auto", "auto"]} tickFormatter={xlmPrice} />
            {scripted(points).map(({ from, to }) => (
              <ReferenceArea key={from} x1={from} x2={to} fill="var(--brake)" fillOpacity={0.12} />
            ))}
            {tooltip(xlmPrice)}
            <Area
              dataKey="price"
              stroke="var(--color-price)"
              strokeWidth={2}
              fill="none"
              dot={false}
              isAnimationActive={false}
            />
          </AreaChart>
        </ChartContainer>
      </figure>
    </div>
  );
}
