import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { StrategyOption } from "@/lib/wire";

interface StrategyPickerProps {
  readonly id: string;
  readonly options: readonly StrategyOption[];
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (kind: string) => void;
}

function needs({ spot, perp }: StrategyOption["needs"]): string {
  if (spot && perp) return " Reads spot prices and funding rates.";
  if (spot) return " Reads spot prices.";
  return perp ? " Reads funding rates." : "";
}

export function StrategyPicker({ id, options, value, disabled, onChange }: StrategyPickerProps) {
  return (
    <Select
      items={options.map((option) => ({ value: option.id as string, label: option.name }))}
      value={value}
      disabled={disabled}
      onValueChange={(next) => next && next !== value && onChange(next)}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false} className="w-(--anchor-width)">
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id} label={option.name}>
              <span className="flex min-w-0 flex-col whitespace-normal">
                <b className="font-[650]">{option.name}</b>
                <span className="text-sm text-muted-foreground">
                  {option.description}
                  {needs(option.needs)}
                </span>
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
