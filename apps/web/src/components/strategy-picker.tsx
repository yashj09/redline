import { ChartCandlestickIcon, PercentIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import type { StrategyOption } from "@/lib/wire";

interface StrategyPickerProps {
  id: string;
  label: string;
  options: readonly StrategyOption[];
  value: string;
  disabled: boolean;
  onChange: (kind: string) => void;
}

export function StrategyPicker({ id, label, options, value, disabled, onChange }: StrategyPickerProps) {
  return (
    <Select
      items={options.map(option => ({ value: option.id, label: option.name }))}
      value={value}
      disabled={disabled}
      onValueChange={next => { if (next && next !== value) onChange(next); }}
    >
      <SelectTrigger id={id} aria-label={label} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false} className="w-96 max-w-(--available-width)">
        <SelectGroup>
          {options.map(option => (
            <SelectItem key={option.id} value={option.id} label={option.name}>
              <span className="flex min-w-0 flex-col gap-1 whitespace-normal">
                <span className="flex flex-wrap items-center gap-2">
                  {option.name}
                  {option.needs.spot && (
                    <Badge variant="outline"><ChartCandlestickIcon data-icon="inline-start" />SDEX spot</Badge>
                  )}
                  {option.needs.perp && (
                    <Badge variant="outline"><PercentIcon data-icon="inline-start" />Perp funding</Badge>
                  )}
                </span>
                <span className="text-xs text-muted-foreground">{option.description}</span>
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
