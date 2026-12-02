import * as vscode from 'vscode';

const MAX_CAPTURED_CHARS = 32_768;
const STREAM_DRAIN_TIMEOUT_MS = 250;

export interface TerminalFailure {
  command: string;
  exitCode: number;
  output: string;
  timestamp: number;
}

interface ActiveExecutionBuffer {
  output: string;
  done: Promise<void>;
}

/**
 * Monitors VS Code Shell Integration terminal executions and retains the latest non-zero failure
 * in memory (100% local, never persisted or sent externally).
 */
export class TerminalMonitor implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly activeBuffers = new Map<vscode.TerminalShellExecution, ActiveExecutionBuffer>();
  private readonly changeEmitter = new vscode.EventEmitter<TerminalFailure | null>();
  public readonly onDidChangeFailure = this.changeEmitter.event;

  private lastFailure: TerminalFailure | null = null;

  public constructor() {
    this.registerListeners();
  }

  public getLastTerminalFailure(): TerminalFailure | null {
    return this.lastFailure;
  }

  public clearLastTerminalFailure(): void {
    this.lastFailure = null;
    this.changeEmitter.fire(null);
  }

  private registerListeners(): void {
    const windowApi = vscode.window as unknown as {
      onDidStartTerminalShellExecution?: typeof vscode.window.onDidStartTerminalShellExecution;
      onDidEndTerminalShellExecution?: typeof vscode.window.onDidEndTerminalShellExecution;
    };

    if (typeof windowApi.onDidEndTerminalShellExecution !== 'function') {
      return;
    }

    if (typeof windowApi.onDidStartTerminalShellExecution === 'function') {
      this.disposables.push(
        windowApi.onDidStartTerminalShellExecution((event) => {
          this.startBuffering(event.execution);
        }),
      );
    }

    this.disposables.push(
      windowApi.onDidEndTerminalShellExecution((event) => {
        void this.handleExecutionEnd(event);
      }),
    );
  }

  private startBuffering(execution: vscode.TerminalShellExecution): void {
    const entry: ActiveExecutionBuffer = {
      output: '',
      done: Promise.resolve(),
    };

    entry.done = (async () => {
      try {
        for await (const chunk of execution.read()) {
          entry.output += chunk;
          if (entry.output.length > MAX_CAPTURED_CHARS) {
            entry.output = entry.output.slice(-MAX_CAPTURED_CHARS);
          }
        }
      } catch {
        // Ignore stream read errors when shell integration is interrupted or closed.
      }
    })();

    this.activeBuffers.set(execution, entry);
  }

  private async handleExecutionEnd(event: vscode.TerminalShellExecutionEndEvent): Promise<void> {
    const entry = this.activeBuffers.get(event.execution);
    this.activeBuffers.delete(event.execution);

    if (event.exitCode === undefined || event.exitCode === 0) {
      return;
    }

    let capturedOutput = '';
    if (entry) {
      await Promise.race([
        entry.done,
        new Promise<void>((resolve) => setTimeout(resolve, STREAM_DRAIN_TIMEOUT_MS)),
      ]);
      capturedOutput = entry.output;
    }

    const command = event.execution.commandLine.value.trim() || 'terminal command';
    this.lastFailure = {
      command,
      exitCode: event.exitCode,
      output: capturedOutput,
      timestamp: Date.now(),
    };
    this.changeEmitter.fire(this.lastFailure);
  }

  public dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.activeBuffers.clear();
    this.changeEmitter.dispose();
  }
}
