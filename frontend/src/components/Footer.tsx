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
    <footer className="border-t border-white/[0.08] bg-[#121428] pb-[env(safe-area-inset-bottom)] text-[#8E93B8]">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-3 px-4 py-5 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-6">
        <div className="space-y-1">
          <p className="text-[#E4E6F2]">
            <strong>DubSync Studio</strong> — {t("footer.poweredBy")}{" "}
            <span className="font-semibold text-[#FFB053]">Sarvam AI</span> (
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
              className="font-semibold text-[#E4E6F2] underline decoration-[#E96C2F] underline-offset-4 hover:text-[#FFB053]"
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
            className="rounded-full border border-white/[0.09] px-3 py-1 font-semibold text-[#E4E6F2] transition hover:border-white/[0.10]"
          >
            GitHub
          </a>
          <a
            href="https://www.sarvam.ai/year-end-hackathon#tracks"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-full border border-[#E96C2F]/60 px-3 py-1 font-semibold text-[#FFB053] transition hover:border-[#E96C2F]"
          >
            {t("footer.hackathon")}
          </a>
        </div>
      </div>
    </footer>
  );
}
