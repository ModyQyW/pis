import { Info, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { t as tr } from "../../lib/i18n";
import type { Bootstrap } from "../../lib/types";
import type { SurfacePackage } from "../../mygo";
import { ConfirmDialog } from "../ConfirmDialog";
import { CheckboxField } from "../ui/checkbox";
import { FormSection } from "../ui/form-section";
import { SectionLabel } from "../ui/section-label";
import {
  BROWSER_PACKAGES,
  COMPUTER_PACKAGES,
  GUARD_LINKS,
  SURFACE_LINKS,
  SourceOption,
} from "./SourceOption";
import { useSettingsSave } from "./useSettingsSave";

export function WebSection({ boot, onReload }: { boot: Bootstrap; onReload: () => void }) {
  const { busy, savePref } = useSettingsSave(onReload);
  return (
    <FormSection
      title={tr("Web access")}
      description={tr(
        "Give pi read access to public web pages and project documents. Local and private network addresses are refused.",
      )}
    >
      <CheckboxField
        checked={boot.settings.webSearch ?? false}
        disabled={busy}
        onCheckedChange={(checked) => void savePref({ webSearch: checked })}
        ariaLabel={tr("Enable web search")}
        className="items-start gap-2 text-label leading-4 text-subtle"
        checkboxClassName="mt-0.5"
      >
        <span>
          {tr("Enable web search")}
          <span className="block text-micro text-faint">
            {tr("pi can search the web through DuckDuckGo. Queries leave this computer.")}
          </span>
        </span>
      </CheckboxField>
      <p className="mt-2 text-micro leading-4 text-faint">
        {tr(
          "Web fetch and document read tools are always available in new chats. They return readable text from PDF, Word, PowerPoint, Excel, and EPUB files inside the project.",
        )}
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
  const sandboxes = (boot.guard.detected ?? [])
    .filter((pkg) => pkg.kind === "sandbox")
    .map((pkg) => pkg.name);

  return (
    <>
      <FormSection
        title={tr("Sandbox")}
        description={tr(
          "Confine every pi process to the project folder. A write outside it fails. Reads, credentials, and the network stay open.",
        )}
      >
        <SectionLabel>{tr("Sandbox source")}</SectionLabel>
        <div className="mt-1.5 flex flex-col gap-1.5">
          <SourceOption
            title={tr("PiS sandbox")}
            badge={boot.settings.sandbox ? tr("Active") : tr("Off")}
            selected={boot.settings.sandbox}
            disabled={busy || !boot.guard.sandboxSupported}
            note={tr(
              "Applies to new chats: a command can write only inside the project, pi's folders, the plan file, and temporary storage.",
            )}
            href={`${docsBase}/guide/settings`}
            onSelect={() => {
              if (!boot.settings.sandbox) setSandboxConfirm(true);
            }}
          />
          {sandboxes.map((name) => (
            <SourceOption
              key={name}
              title={name}
              badge={tr("Installed")}
              selected={false}
              checkable={false}
              note={tr(
                "Runs inside pi. PiS cannot switch it on or off; both boundaries can stay on.",
              )}
              href={GUARD_LINKS[name]}
            />
          ))}
          <SourceOption
            title={tr("No sandbox")}
            badge={boot.settings.sandbox ? tr("Off") : tr("Active")}
            selected={!boot.settings.sandbox}
            disabled={busy}
            note={tr("No write boundary. A command can write anywhere pi can.")}
            onSelect={() => {
              if (boot.settings.sandbox) void savePref({ sandbox: false });
            }}
          />
        </div>
        {!boot.guard.sandboxSupported ? (
          <p className="mt-1.5 text-micro leading-4 text-faint">
            {tr("The sandbox needs macOS with sandbox-exec or Linux with bubblewrap (bwrap).")}
          </p>
        ) : null}
        <p className="mt-2 flex items-start gap-2 text-micro leading-4 text-faint">
          <Info size={12} className="mt-px shrink-0" aria-hidden="true" />
          <span>
            {tr(
              "The PiS sandbox and a sandbox extension are independent; enabling one does not disable the other.",
            )}
          </span>
        </p>
        <div className="mt-3">
          <SectionLabel>{tr("A command can write in")}</SectionLabel>
          <ul className="mt-1.5 divide-y divide-border overflow-hidden rounded-lg border border-border text-micro">
            {[
              [tr("The project folder"), workspace ?? boot.settings.lastWorkspace ?? "—"],
              [tr("pi's own configuration and sessions"), "~/.pi/agent"],
              [tr("The plan file and temporary storage"), "TMPDIR"],
            ].map(([label, path]) => (
              <li
                key={label}
                className="flex items-center justify-between gap-3 bg-surface px-2.5 py-2"
              >
                <span className="text-subtle">{label}</span>
                <span className="truncate font-mono text-faint">{path}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="mt-2 flex items-start gap-2 text-micro leading-4 text-faint">
          <Info size={12} className="mt-px shrink-0" aria-hidden="true" />
          {tr(
            "A build that writes a cache outside these folders fails. Turn the sandbox off for that project.",
          )}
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

/** One control surface: PiS's guard plus the known packages for it. */
function SurfaceSection({
  title,
  description,
  items,
  installed,
  guardActive,
  guardNote,
  warning,
  docsHref,
}: {
  title: string;
  description: string;
  items: readonly (readonly [string, string])[];
  installed: SurfacePackage[];
  guardActive: boolean;
  guardNote: string;
  warning?: string;
  docsHref: string;
}) {
  return (
    <FormSection title={title} description={description}>
      {warning ? (
        <p className="mb-2 flex items-start gap-2 rounded-md border border-warning/25 bg-warning/5 px-2 py-1.5 text-micro leading-4 text-warning">
          <TriangleAlert size={12} className="mt-px shrink-0" aria-hidden="true" />
          <span>{warning}</span>
        </p>
      ) : null}
      <SectionLabel>{tr("Active source")}</SectionLabel>
      <div className="mt-1.5 flex flex-col gap-1.5">
        <SourceOption
          title={tr("PiS guard")}
          badge={guardActive ? tr("Active") : tr("Off")}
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
      <p className="mt-2 flex items-start gap-2 text-micro leading-4 text-faint">
        <Info size={12} className="mt-px shrink-0" aria-hidden="true" />
        <span>
          {tr("PiS cannot switch an installed package off. Removing a package needs pi remove.")}
        </span>
      </p>
    </FormSection>
  );
}

export function ComputerSection({ boot, docsBase }: { boot: Bootstrap; docsBase: string }) {
  return (
    <SurfaceSection
      title={tr("Computer control")}
      description={tr(
        "Desktop control comes from an installed pi package. PiS adds no desktop tools of its own.",
      )}
      items={COMPUTER_PACKAGES}
      installed={boot.computer}
      guardActive={boot.guard.active}
      guardNote={tr("Asks before a call that changes the desktop, and blocks one in Plan mode.")}
      docsHref={`${docsBase}/guide/approvals`}
    />
  );
}

export function BrowserSection({ boot, docsBase }: { boot: Bootstrap; docsBase: string }) {
  return (
    <SurfaceSection
      title={tr("Browser control")}
      description={tr(
        "Browser control comes from an installed pi package. PiS adds no browser tools of its own.",
      )}
      items={BROWSER_PACKAGES}
      installed={boot.browser}
      guardActive={boot.guard.active}
      guardNote={tr("Asks before a call that changes a browser, and blocks one in Plan mode.")}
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
