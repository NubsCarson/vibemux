// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button } from "@repo/ui";
import { Component, type ReactNode } from "react";

export interface ErrorBoundaryProps {
  readonly children: ReactNode;
}

interface ErrorBoundaryState {
  readonly errorMessage: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { errorMessage: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message = error instanceof Error ? error.message : "Unexpected UI error";
    return { errorMessage: message };
  }

  override render() {
    if (this.state.errorMessage !== null) {
      return (
        <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 p-6">
          <Alert variant="destructive">{this.state.errorMessage}</Alert>
          <div>
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                this.setState({ errorMessage: null });
              }}
            >
              Retry View
            </Button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
