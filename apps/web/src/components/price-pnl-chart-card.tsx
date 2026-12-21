import { useMemo } from "react";
import { ActivityIcon } from "lucide-react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

export interface ChartPoint {
  readonly id: string;
  readonly timeLabel: string;
  readonly observedAt: number;
  readonly price: number;
  readonly equity: number | null;
  readonly pnl: number | null;
  readonly isScenario: boolean;
  readonly scenario?: string;
}

interface PricePnlChartCardProps {
  readonly points: readonly ChartPoint[];
  readonly activeScenario: string | null;
  readonly hasSelectedMandate: boolean;
}

const CHART_CONFIG = {
  price: {
    label: "XLM / USD",
    color: "var(--chart-1)",
  },
  equity: {
    label: "Mandate Equity (USDC)",
    color: "var(--chart-2)",
  },
} satisfies ChartConfig;

interface ScenarioSpan {
  readonly startLabel: string;
  readonly endLabel: string;
  readonly scenario: string;
}

function computeScenarioSpans(points: readonly ChartPoint[]): ScenarioSpan[] {
  const spans: ScenarioSpan[] = [];
  let current: { startLabel: string; endLabel: string; scenario: string } | null = null;
  for (const pt of points) {
    if (pt.isScenario && pt.scenario) {
      if (current && current.scenario === pt.scenario) {
        current.endLabel = pt.timeLabel;
      } else {
        if (current) spans.push(current);
        current = { startLabel: pt.timeLabel, endLabel: pt.timeLabel, scenario: pt.scenario };
      }
    } else if (current) {
      spans.push(current);
      current = null;
    }
  }
  if (current) spans.push(current);
  return spans;
}

export function PricePnlChartCard({
  points,
  activeScenario,
  hasSelectedMandate,
}: PricePnlChartCardProps) {
  const spans = useMemo(() => computeScenarioSpans(points), [points]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>XLM/USD Feed &amp; Mandate Equity</CardTitle>
        <CardDescription>
          Live oracle price alongside selected Mandate equity. Shaded intervals mark labelled demo scenarios.
        </CardDescription>
        <CardAction>
          {activeScenario ? (
            <Badge variant="destructive">Scenario: {activeScenario}</Badge>
          ) : (
            <Badge variant="outline">Live Feed</Badge>
          )}
        </CardAction>
      </CardHeader>
      <CardContent>
        {points.length < 2 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ActivityIcon />
              </EmptyMedia>
              <EmptyTitle>Waiting for price ticks</EmptyTitle>
              <EmptyDescription>
                Ticks stream over SSE every 5 seconds. Equity tracks automatically once a Mandate is deployed.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ChartContainer config={CHART_CONFIG} className="h-72 w-full">
            <ComposedChart data={[...points]} margin={{ top: 8, right: 12, bottom: 8, left: 4 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="timeLabel"
                tickLine={false}
                axisLine={false}
                minTickGap={24}
              />
              <YAxis
                yAxisId="price"
                orientation="left"
                tickLine={false}
                axisLine={false}
                domain={["auto", "auto"]}
                tickFormatter={(v: number) => `$${v.toFixed(4)}`}
                width={68}
              />
              {hasSelectedMandate && (
                <YAxis
                  yAxisId="equity"
                  orientation="right"
                  tickLine={false}
                  axisLine={false}
                  domain={["auto", "auto"]}
                  tickFormatter={(v: number) => `${v.toFixed(2)}`}
                  width={54}
                />
              )}
              {spans.map((span, idx) => (
                <ReferenceArea
                  key={`${span.scenario}-${idx}`}
                  yAxisId="price"
                  x1={span.startLabel}
                  x2={span.endLabel}
                  fill="var(--destructive)"
                  fillOpacity={0.14}
                  stroke="var(--destructive)"
                  strokeOpacity={0.35}
                />
              ))}
              <ChartTooltip content={<ChartTooltipContent />} />
              <ChartLegend content={<ChartLegendContent />} />
              <Line
                yAxisId="price"
                type="monotone"
                dataKey="price"
                stroke="var(--color-price)"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
              {hasSelectedMandate && (
                <Line
                  yAxisId="equity"
                  type="monotone"
                  dataKey="equity"
                  stroke="var(--color-equity)"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              )}
            </ComposedChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
