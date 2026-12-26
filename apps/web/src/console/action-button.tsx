import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

interface ActionButtonProps extends React.ComponentProps<typeof Button> {
  /** This button's own action is running. */
  readonly running?: boolean;
}

export function ActionButton({ running = false, children, ...props }: ActionButtonProps) {
  return (
    <Button type="button" {...props}>
      {running && <Spinner data-icon="inline-start" />}
      {children}
    </Button>
  );
}
