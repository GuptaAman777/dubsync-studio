import { useI18n } from "../i18n";

interface FooterProps {
  models?: {
    stt?: string;
    translate?: string;
    emotion?: string;
    prism?: string;
    llm?: string;
    tts_beta?: string;
    tts_baseline?: string;
  };
}

export function Footer({ models }: FooterProps) {
  const { t } = useI18n();
  const stt = models?.stt || "saaras:v4";
  const trans = models?.translate && models.translate !== "sarvam-105b" ? models.translate : null;
  const prism = models?.emotion === "sarvam-prism" ? models?.prism || "sarvam-prism" : null;
  const llm = models?.llm || "sarvam-105b";
  return (
    <footer className="border-t border-hair/[0.08] bg-chrome pb-[env(safe-area-inset-bottom)] text-mute">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-3 px-4 py-5 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-6">
        <div className="space-y-1">
          <p className="text-ink">
            <strong>DubSync Studio</strong> — {t("footer.poweredBy")}{" "}
            <span className="font-semibold text-sig-am-ink">Sarvam AI</span> (
            <code>{stt}</code>
            {trans && (
              <>
                {" "}
                · <code>{trans}</code>
              </>
            )}
            {prism && (
              <>
                {" "}
                · <code>{prism}</code>
              </>
            )}{" "}
            · <code>{llm}</code> · <code>bulbul:v4-pro</code> ·{" "}
            <code>bulbul:v4-flash</code> · <code>bulbul:v3</code>).
          </p>
          <p>
            {t("footer.uiCredit")}{" "}
            <a
              href="https://www.sarvam.ai/year-end-hackathon#tracks"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-ink underline decoration-sig-or underline-offset-4 hover:text-sig-am-ink"
            >
              Sarvam Year-End Hackathon
            </a>
            . {t("footer.uiCreditEnd")}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-3">
          <a
            href="https://github.com/GuptaAman777/dubsync-studio"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-full border border-hair/[0.09] px-3 py-1 font-semibold text-ink transition hover:border-hair/[0.10]"
          >
            GitHub
          </a>
          <a
            href="https://www.sarvam.ai/year-end-hackathon#tracks"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-full border border-sig-or/60 px-3 py-1 font-semibold text-sig-am-ink transition hover:border-sig-or"
          >
            {t("footer.hackathon")}
          </a>
        </div>
      </div>
    </footer>
  );
}
