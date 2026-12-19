import { Info, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";

import { api } from "../../lib/api";
import { t as tr } from "../../lib/i18n";
import type { Bootstrap } from "../../lib/types";
import type { SurfacePackage } from "../../mygo";
import { ConfirmDialog } from "../ConfirmDialog";
import { FormSection } from "../ui/form-section";
import { InfoTip } from "../ui/info-tip";
import { SectionLabel } from "../ui/section-label";
import { SwitchField } from "../ui/switch";
import {
  BROWSER_PACKAGES,
  COMPUTER_PACKAGES,
  GUARD_LINKS,
  SURFACE_LINKS,
  WEB_LINKS,
  SourceOption,
  integrationNote,
} from "./SourceOption";
import { useSettingsSave } from "./useSettingsSave";

function OpenGuide({ href }: { href: string }) {
  return (
    <button
      type="button"
      className="text-brand-ink underline underline-offset-2"
      onClick={() => void api.openExternal(href)}
    >
      {tr("Open guide")}
    </button>
  );
}

export function WebSection({
  boot,
  onReload,
  docsBase,
}: {
  boot: Bootstrap;
  onReload: () => void;
  docsBase: string;
}) {
  const { busy, savePref } = useSettingsSave(onReload);
  const webPackage = (boot.integrations?.web ?? []).find((pkg) => pkg.mode === "pi-web-access");
  return (
    <FormSection
      title={tr("Web access")}
      titleInfo={
        <InfoTip label={tr("About web access")}>
          {tr(
            "Web tools let pi read public pages and search the web. Local and private network addresses stay blocked.",
          )}
        </InfoTip>
      }
      description={tr(
        "Give pi read access to public web pages and project documents. Local and private network addresses are refused.",
      )}
    >
      <div className="flex flex-col gap-3">
        <SwitchField
          checked={boot.settings.webSearch ?? false}
          disabled={busy}
          onCheckedChange={(checked) => void savePref({ webSearch: checked })}
          label={tr("Enable web search")}
          description={tr("pi can search the web through DuckDuckGo. Queries leave this computer.")}
          ariaLabel={tr("Enable web search")}
        />
        <div>
          <div className="flex items-center gap-1.5">
            <SectionLabel>{tr("External package")}</SectionLabel>
            <InfoTip label={tr("About pi-web-access")}>
              {tr(
                "pi-web-access runs inside pi and adds its own web_search and fetch_content tools. It can work beside PiS's built-in search tool.",
              )}
            </InfoTip>
          </div>
          <div className="mt-2">
            <SourceOption
              title="pi-web-access"
              badge={
                webPackage?.active
                  ? tr("Active")
                  : webPackage?.installed
                    ? tr("Installed")
                    : tr("Not installed")
              }
              selected={false}
              checkable={false}
              note={integrationNote(
                webPackage,
                tr(
                  "Loaded by pi. Configure providers in web-search.json inside the pi agent folder.",
                ),
                {
                  missing: tr(
                    "Not installed. Install it with pi, then reload the pi configuration.",
                  ),
                },
              )}
              href={WEB_LINKS["pi-web-access"]}
            />
          </div>
        </div>
      </div>
      <p className="mt-3 text-micro leading-5 text-faint">
        {tr(
          "Web fetch and document read tools are always available in new chats. They return readable text from PDF, Word, PowerPoint, Excel, and EPUB files inside the project.",
        )}
      </p>
      <p className="mt-1.5 text-micro leading-5 text-faint">
        {tr("See the web access guide for search providers and package setup.")}{" "}
        <OpenGuide href={`${docsBase}/guide/settings`} />
      </p>
    </FormSection>
  );
}

export function SandboxSection({
  boot,
  onReload,
  workspace,
  docsBase,
}: {
  boot: Bootstrap;
  onReload: () => void;
  workspace?: string;
  docsBase: string;
}) {
  const { busy, savePref } = useSettingsSave(onReload);
  const [sandboxConfirm, setSandboxConfirm] = useState(false);
  const knownSandbox = boot.integrations?.sandbox ?? [];
  const detected = (boot.guard.detected ?? [])
    .filter((pkg) => pkg.kind === "sandbox")
    .map((pkg) => pkg.name);
  const extraSandbox = detected.filter(
    (name) => !knownSandbox.some((pkg) => pkg.name === name || pkg.mode === name),
  );
  const canToggle = boot.settings.sandbox || boot.guard.sandboxSupported;

  return (
    <>
      <FormSection
        title={tr("Sandbox")}
        titleInfo={
          <InfoTip label={tr("About sandbox")}>
            {tr(
              "The PiS sandbox limits writes for each new pi process. Sandbox extensions run inside pi and stay independent.",
            )}
          </InfoTip>
        }
        description={tr(
          "Confine every pi process to the project folder. A write outside it fails. Reads, credentials, and the network stay open.",
        )}
      >
        <div className="flex flex-col gap-3">
          <SwitchField
            checked={boot.settings.sandbox}
            disabled={busy || !canToggle}
            onCheckedChange={(checked) => {
              if (checked) setSandboxConfirm(true);
              else void savePref({ sandbox: false });
            }}
            label={tr("Enable PiS sandbox")}
            description={tr(
              "Applies to new chats: a command can write only inside the project, pi's folders, the plan file, and temporary storage.",
            )}
            ariaLabel={tr("Enable PiS sandbox")}
          />
          {!boot.guard.sandboxSupported ? (
            <p className="text-micro leading-5 text-faint">
              {tr("The sandbox needs macOS with sandbox-exec or Linux with bubblewrap (bwrap).")}
            </p>
          ) : null}
          <div>
            <div className="flex items-center gap-1.5">
              <SectionLabel>{tr("Sandbox extensions")}</SectionLabel>
              <InfoTip label={tr("About sandbox extensions")}>
                {tr(
                  "These packages limit tools inside pi. PiS lists them for visibility and does not switch them on or off.",
                )}
              </InfoTip>
            </div>
            <div className="mt-2 flex flex-col gap-2">
              {knownSandbox.map((pkg) => (
                <SourceOption
                  key={pkg.mode}
                  title={pkg.name}
                  badge={
                    pkg.active
                      ? tr("Active")
                      : pkg.installed
                        ? tr("Installed")
                        : tr("Not installed")
                  }
                  selected={false}
                  checkable={false}
                  note={integrationNote(
                    pkg,
                    pkg.mode === "pi-deltabox"
                      ? tr(
                          "Loaded by pi. Sandbox is off unless deltabox.json sets isolation to deltabox.",
                        )
                      : pkg.mode === "pi-sandbox"
                        ? tr(
                            "Loaded by pi. Requires ripgrep on PATH. Configure sandbox.json in the pi agent folder or .pi/sandbox.json.",
                          )
                        : tr("Loaded by pi. Runs inside pi; PiS cannot switch it on or off."),
                    {
                      missing: tr(
                        "Not installed. Install the package with pi, then reload the pi configuration.",
                      ),
                    },
                  )}
                  href={GUARD_LINKS[pkg.mode] ?? GUARD_LINKS[pkg.name]}
                />
              ))}
              {extraSandbox.map((name) => (
                <SourceOption
                  key={name}
                  title={name}
                  badge={tr("Active")}
                  selected={false}
                  checkable={false}
                  note={tr("Loaded by pi. Runs inside pi; PiS cannot switch it on or off.")}
                  href={GUARD_LINKS[name]}
                />
              ))}
            </div>
          </div>
        </div>
        <p className="mt-3 flex items-start gap-2 text-micro leading-5 text-faint">
          <Info size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {tr(
              "The PiS sandbox and a sandbox extension are independent; enabling one does not disable the other.",
            )}
          </span>
        </p>
        <div className="mt-4">
          <SectionLabel>{tr("A command can write in")}</SectionLabel>
          <ul className="mt-2 divide-y divide-border overflow-hidden rounded-lg border border-border text-micro">
            {[
              [tr("The project folder"), workspace ?? boot.settings.lastWorkspace ?? "—"],
              [tr("pi's own configuration and sessions"), "~/.pi/agent"],
              [tr("The plan file and temporary storage"), "TMPDIR"],
            ].map(([label, path]) => (
              <li
                key={label}
                className="flex items-center justify-between gap-3 bg-surface px-3 py-2.5 leading-5"
              >
                <span className="text-subtle">{label}</span>
                <span className="truncate font-mono text-faint">{path}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="mt-2.5 flex items-start gap-2 text-micro leading-5 text-faint">
          <Info size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {tr(
              "A build that writes a cache outside these folders fails. Turn the sandbox off for that project.",
            )}
          </span>
        </p>
        <p className="mt-2 text-micro leading-5 text-faint">
          <OpenGuide href={`${docsBase}/guide/settings`} />
        </p>
      </FormSection>
      <ConfirmDialog
        open={sandboxConfirm}
        onOpenChange={setSandboxConfirm}
        title={tr("Sandbox new chats?")}
        message={tr(
          "Every new pi process can write only inside the project, pi's own folders, the plan file, and temporary storage. A command that writes anywhere else fails until you turn the sandbox off.",
        )}
        confirmLabel={tr("Turn on sandbox")}
        busy={busy}
        onConfirm={async () => {
          setSandboxConfirm(false);
          await savePref({ sandbox: true });
        }}
      />
    </>
  );
}

/** One control surface: PiS approval and plan rules plus installed packages. */
function SurfaceSection({
  title,
  titleInfo,
  description,
  allowLabel,
  allowDescription,
  disabled,
  onDisabledChange,
  busy,
  items,
  installed,
  guardActive,
  guardNote,
  warning,
  docsHref,
}: {
  title: string;
  titleInfo: ReactNode;
  description: string;
  allowLabel: string;
  allowDescription: string;
  disabled: boolean;
  onDisabledChange: (disabled: boolean) => void;
  busy: boolean;
  items: readonly (readonly [string, string])[];
  installed: SurfacePackage[];
  guardActive: boolean;
  guardNote: string;
  warning?: string;
  docsHref: string;
}) {
  return (
    <FormSection title={title} titleInfo={titleInfo} description={description}>
      <div className="flex flex-col gap-3">
        <SwitchField
          checked={!disabled}
          disabled={busy}
          onCheckedChange={(checked) => onDisabledChange(!checked)}
          label={allowLabel}
          description={allowDescription}
          ariaLabel={allowLabel}
        />
        {warning ? (
          <p className="flex items-start gap-2 rounded-lg border border-warning/25 bg-warning/5 px-3 py-2.5 text-micro leading-5 text-warning">
            <TriangleAlert size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{warning}</span>
          </p>
        ) : null}
        <div>
          <SectionLabel>{tr("Control packages")}</SectionLabel>
          <div className="mt-2 flex flex-col gap-2">
            <SourceOption
              title={tr("PiS guard")}
              badge={guardActive ? tr("Active") : tr("Available")}
              selected={guardActive}
              checkable={false}
              note={guardNote}
              href={docsHref}
            />
            {items.map(([mode, name]) => {
              const pkg = installed.find((item) => item.mode === mode);
              return (
                <SourceOption
                  key={mode}
                  title={name}
                  badge={pkg ? tr("Installed") : tr("Not installed")}
                  selected={false}
                  checkable={false}
                  note={
                    pkg
                      ? tr("Installed · {source}", { source: pkg.source })
                      : tr(
                          "Not installed. Install the package with pi, then reload the pi configuration.",
                        )
                  }
                  href={SURFACE_LINKS[mode]}
                />
              );
            })}
          </div>
        </div>
        <p className="flex items-start gap-2 text-micro leading-5 text-faint">
          <Info size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {tr("PiS cannot switch an installed package off. Removing a package needs pi remove.")}
          </span>
        </p>
      </div>
    </FormSection>
  );
}

export function ComputerSection({
  boot,
  onReload,
  docsBase,
}: {
  boot: Bootstrap;
  onReload: () => void;
  docsBase: string;
}) {
  const { busy, savePref } = useSettingsSave(onReload);
  return (
    <SurfaceSection
      title={tr("Computer control")}
      titleInfo={
        <InfoTip label={tr("About computer control")}>
          {tr(
            "Computer control lets a pi package inspect the screen and send desktop input. Turn it off to block every desktop tool call in new chats.",
          )}
        </InfoTip>
      }
      description={tr(
        "Desktop control comes from an installed pi package. PiS adds no desktop tools of its own.",
      )}
      allowLabel={tr("Allow computer control")}
      allowDescription={tr(
        "When off, PiS blocks every desktop tool call in new chats. The package stays installed.",
      )}
      disabled={boot.settings.computerDisabled ?? false}
      onDisabledChange={(disabled) => void savePref({ computerDisabled: disabled })}
      busy={busy}
      items={COMPUTER_PACKAGES}
      installed={boot.computer}
      guardActive={boot.guard.active}
      guardNote={tr(
        "Asks before a call that changes the desktop, and blocks one in Plan mode while computer control is on.",
      )}
      docsHref={`${docsBase}/guide/approvals`}
    />
  );
}

export function BrowserSection({
  boot,
  onReload,
  docsBase,
}: {
  boot: Bootstrap;
  onReload: () => void;
  docsBase: string;
}) {
  const { busy, savePref } = useSettingsSave(onReload);
  return (
    <SurfaceSection
      title={tr("Browser control")}
      titleInfo={
        <InfoTip label={tr("About browser control")}>
          {tr(
            "Browser control lets a pi package drive a browser. Turn it off to block every browser tool call in new chats.",
          )}
        </InfoTip>
      }
      description={tr(
        "Browser control comes from an installed pi package. PiS adds no browser tools of its own.",
      )}
      allowLabel={tr("Allow browser control")}
      allowDescription={tr(
        "When off, PiS blocks every browser tool call in new chats. The package stays installed.",
      )}
      disabled={boot.settings.browserDisabled ?? false}
      onDisabledChange={(disabled) => void savePref({ browserDisabled: disabled })}
      busy={busy}
      items={BROWSER_PACKAGES}
      installed={boot.browser}
      guardActive={boot.guard.active}
      guardNote={tr(
        "Asks before a call that changes a browser, and blocks one in Plan mode while browser control is on.",
      )}
      warning={
        boot.browser.filter((pkg) => pkg.mode === "browser-amaster" || pkg.mode === "browser-pi")
          .length > 1
          ? tr(
              "These packages share the browser_ tool prefix. Use one at a time and remove the other with pi remove.",
            )
          : undefined
      }
      docsHref={`${docsBase}/guide/approvals`}
    />
  );
}
