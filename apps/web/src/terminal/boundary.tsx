import { Component } from "react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

interface BoundaryProps {
  readonly children: React.ReactNode;
}

/** Keeps the rest of the terminal up when one part fails to load, like after a new version went out. */
export class Boundary extends Component<BoundaryProps, { readonly failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Alert variant="destructive" className="min-w-0">
        <AlertTitle>This part didn’t load.</AlertTitle>
        <AlertDescription>Check your connection, then reload the page.</AlertDescription>
        <AlertAction>
          <Button variant="next" size="sm" onClick={() => location.reload()}>Reload</Button>
        </AlertAction>
      </Alert>
    );
  }
}
