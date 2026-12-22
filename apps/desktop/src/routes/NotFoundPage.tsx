/**
 * The address doesn't lead anywhere (an old link, a deleted chat), or a page broke while
 * drawing. Either way: say so plainly, and offer the way back.
 */

import { Component, type ErrorInfo, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { PageTop } from "../components/PageTop";
import { t } from "../i18n";

export function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <div className="home home-slim">
      <PageTop title={t("هالصفحة مش موجودة.")} line={t("يمكن انحذفت، أو الرابط قديم")} person="search" />
      <div className="page-panel flex flex-wrap items-center gap-2 p-4">
        <button type="button" className="tap tap-text tap-go" onClick={() => navigate("/")}>
          {t("ارجع للرئيسية")}
        </button>
        <button type="button" className="tap tap-text" onClick={() => navigate(-1)}>
          {t("الصفحة اللي قبل")}
        </button>
      </div>
    </div>
  );
}

/** What a page that threw shows instead of a blank window. */
function Broken({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div className="home home-slim">
      <PageTop title={t("هالصفحة تعطّلت.")} line={t("باقي رفيق شغّال")} person="thinking" />
      <div className="page-panel p-4">
        <p className="break-words px-1 pb-3 font-mono text-[13px]" style={{ color: "var(--color-ink-muted)" }} dir="auto">
          {error.message || t("خطأ غير معروف.")}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="tap tap-text tap-go" onClick={onRetry}>
            {t("جرّب مرة تانية")}
          </button>
          <button
            type="button"
            className="tap tap-text"
            onClick={() => {
              window.location.hash = "#/";
              onRetry();
            }}
          >
            {t("ارجع للرئيسية")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Catches a page that throws while rendering, so the rest of the app keeps working.
 * `resetOn` changes with the route: moving to another page clears the error. (It isn't a key:
 * that would build the page again on every move, even when nothing is wrong.) */
export class PageErrorBoundary extends Component<{ children: ReactNode; resetOn: string }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  componentDidUpdate(before: { resetOn: string }) {
    if (this.state.error && before.resetOn !== this.props.resetOn) this.setState({ error: null });
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("page crashed", error, info.componentStack);
  }

  render() {
    return this.state.error ? <Broken error={this.state.error} onRetry={() => this.setState({ error: null })} /> : this.props.children;
  }
}
