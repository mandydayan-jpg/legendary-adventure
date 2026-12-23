import { Component, type ReactNode } from 'react';

interface Props {
  readonly children: ReactNode;
  /** What happened, as a full sentence. */
  readonly title: string;
  /** What still works and what to do. */
  readonly advice: string;
  /** A change of this value clears the error, because the input that caused it is gone. */
  readonly resetKey?: unknown;
}
interface State {
  readonly failed: boolean;
}

/** Keeps a failure in one part of the page from taking down the rest. React itself reports the error to the console. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidUpdate(previous: Props): void {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="failure" role="alert">
        <p>
          <strong>{this.props.title}</strong> {this.props.advice}
        </p>
        <button
          type="button"
          className="button"
          onClick={() => {
            this.setState({ failed: false });
          }}
        >
          ניסיון נוסף
        </button>
      </div>
    );
  }
}
