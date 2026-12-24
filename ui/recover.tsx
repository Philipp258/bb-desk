// A part of Desk whose file can't be loaded (a release replaced the files while the page was open, or the network
// dropped) says so plainly and keeps trying by itself; Reload gets the new version at once. bb would otherwise show
// only "plugin desk crashed" and disable Desk until the page is reloaded.
import { experimental_lazy } from "@get-bb/plugin-sdk/app";
import { useEffect, useState, type ComponentType } from "react";

const RETRY_MS = 4000;

/** Like experimental_lazy, but a file that fails to load shows a plain notice and is tried again every few seconds. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = ComponentType<any>;
export function recoverableLazy<C extends AnyComponent>(load: () => Promise<{ default: C }>, what: string) {
  return experimental_lazy<C>(() =>
    load().catch((first: unknown) => ({
      default: function Recovering(props: object) {
        const [Loaded, setLoaded] = useState<AnyComponent | null>(null);
        const [error, setError] = useState<unknown>(first);
        const [tries, setTries] = useState(1);
        useEffect(() => {
          if (Loaded) return;
          const t = window.setTimeout(() => {
            load()
              .then((m) => setLoaded(() => m.default))
              .catch((e: unknown) => {
                setError(e);
                setTries((n) => n + 1);
              });
          }, RETRY_MS);
          return () => window.clearTimeout(t);
        }, [Loaded, tries]);
        if (Loaded) return <Loaded {...props} />;
        return <LoadFailed what={what} error={error} tries={tries} />;
      },
    }) as unknown as { default: C }),
  );
}

function LoadFailed({ what, error, tries }: { what: string; error: unknown; tries: number }) {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return (
    <div className="mx-auto w-full max-w-2xl p-4">
      <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-3 text-sm text-destructive">
        <div className="font-semibold">{offline ? `${what} couldn't load: this device is offline.` : `${what} couldn't load. Desk was probably just updated.`}</div>
        <div className="mt-1 text-foreground/80">
          Trying again every few seconds (tried {tries} time{tries === 1 ? "" : "s"}). Reload loads the newest version at once; nothing you did is lost.
        </div>
        <button type="button" className="mt-3 min-h-10 rounded-full bg-destructive px-4 text-sm font-semibold text-white" onClick={() => window.location.reload()}>
          Reload
        </button>
        <details className="mt-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer">What the browser said</summary>
          <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words">{text}</pre>
        </details>
      </div>
    </div>
  );
}
