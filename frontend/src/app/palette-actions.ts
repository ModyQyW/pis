import {
  Clock,
  Copy,
  Eraser,
  FileUp,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  HelpCircle,
  LogIn,
  Minimize2,
  Palette as PaletteIcon,
  PanelLeft,
  PanelRight,
  Pencil,
  Plus,
  RefreshCw,
  Scissors,
  Server,
  Settings2,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { PaletteAction } from "../components/CommandPalette";
import type { CompactMode } from "../components/CompactDialog";
import { api } from "../lib/api";
import { insideShell } from "../lib/api-env";
import { t } from "../lib/i18n";
import { formatCombo, type BindingAction } from "../lib/keybindings";
import { toast } from "../lib/toast";
import type { Palette } from "../lib/types";
import type { Info as TrustInfo } from "../mygo";
import { useChat } from "../store/chat";
import { checkpointExternalCommand } from "../lib/checkpoint-mode";

export function buildPaletteActions({
  ready,
  bindings,
  checkpointMode,
  insertComposerCommand,
  load,
  handleNewChat,
  handleOpenProject,
  handleClone,
  handleCompact,
  handlePack,
  handleRedact,
  handleImportSession,
  handleUnpackSession,
  choosePalette,
  toggleRight,
  toggleSidebar,
  setWorktreeOpen,
  setCheckpointsOpen,
  setTreeOpen,
  setCompactDialog,
  setScheduleOpen,
  setMCPOpen,
  setSettingsOpen,
  setRenameOpen,
  setModelPickerOpen,
  setLoginOpen,
  setTrustOpen,
  setVibeOpen,
  setSecurityOpen,
  setCollabOpen,
  setRootsOpen,
  setCollectConfirm,
  setWebPreviewOpen,
  setTrustInfo,
}: {
  ready: boolean;
  bindings: Record<BindingAction, string>;
  checkpointMode: string;
  insertComposerCommand: (command: string) => void;
  load: () => Promise<void>;
  handleNewChat: () => Promise<void>;
  handleOpenProject: () => Promise<void>;
  handleClone: () => Promise<void>;
  handleCompact: () => Promise<void>;
  handlePack: () => Promise<void>;
  handleRedact: () => Promise<void>;
  handleImportSession: () => Promise<void>;
  handleUnpackSession: () => Promise<void>;
  choosePalette: (next: Palette) => Promise<void>;
  toggleRight: () => void;
  toggleSidebar: () => void;
  setWorktreeOpen: Dispatch<SetStateAction<boolean>>;
  setCheckpointsOpen: Dispatch<SetStateAction<boolean>>;
  setTreeOpen: Dispatch<SetStateAction<boolean>>;
  setCompactDialog: Dispatch<SetStateAction<{ mode: CompactMode } | null>>;
  setScheduleOpen: Dispatch<SetStateAction<boolean>>;
  setMCPOpen: Dispatch<SetStateAction<boolean>>;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setRenameOpen: Dispatch<SetStateAction<boolean>>;
  setModelPickerOpen: Dispatch<SetStateAction<boolean>>;
  setLoginOpen: Dispatch<SetStateAction<boolean>>;
  setTrustOpen: Dispatch<SetStateAction<boolean>>;
  setVibeOpen: Dispatch<SetStateAction<boolean>>;
  setSecurityOpen: Dispatch<SetStateAction<boolean>>;
  setCollabOpen: Dispatch<SetStateAction<boolean>>;
  setRootsOpen: Dispatch<SetStateAction<boolean>>;
  setCollectConfirm: Dispatch<SetStateAction<boolean>>;
  setWebPreviewOpen: Dispatch<SetStateAction<boolean>>;
  setTrustInfo: Dispatch<SetStateAction<TrustInfo | null>>;
}): PaletteAction[] {
  if (!ready) return [];
  const externalCheckpoint = checkpointExternalCommand(checkpointMode);
  return [
    {
      id: "new",
      label: "New chat",
      group: "Session",
      icon: Plus,
      shortcut: formatCombo(bindings.newChat),
      run: () => void handleNewChat(),
    },
    {
      id: "open",
      label: "Open project…",
      group: "Workspace",
      icon: FolderOpen,
      shortcut: formatCombo(bindings.openProject),
      run: () => void handleOpenProject(),
    },
    {
      id: "worktrees",
      label: "Manage worktrees…",
      group: "Workspace",
      icon: FolderGit2,
      run: () => setWorktreeOpen(true),
    },
    ...(checkpointMode === "off"
      ? []
      : [
          {
            id: "checkpoints",
            label: externalCheckpoint ? "Rewind" : "Checkpoints…",
            group: "Session",
            icon: FolderGit2,
            run: () =>
              externalCheckpoint
                ? insertComposerCommand(externalCheckpoint)
                : setCheckpointsOpen(true),
          },
        ]),
    {
      id: "tree",
      label: "Session tree…",
      group: "Session",
      icon: GitBranch,
      shortcut: formatCombo(bindings.sessionTree),
      run: () => setTreeOpen(true),
    },
    {
      id: "clone",
      label: "Clone branch",
      group: "Session",
      icon: Copy,
      run: () => void handleClone(),
    },
    {
      id: "compact",
      label: "Compact context",
      group: "Session",
      icon: Minimize2,
      shortcut: formatCombo(bindings.compact),
      run: () => void handleCompact(),
    },
    {
      id: "compact-focus",
      label: "Compact with focus…",
      group: "Session",
      icon: Scissors,
      run: () => setCompactDialog({ mode: "compact" }),
    },
    {
      id: "handoff",
      label: "Handoff checkpoint…",
      group: "Session",
      icon: Eraser,
      run: () => setCompactDialog({ mode: "handoff" }),
    },
    {
      id: "shake",
      label: "Drop bulk output…",
      group: "Session",
      icon: FileUp,
      run: () => setCompactDialog({ mode: "shake" }),
    },
    {
      id: "schedule",
      label: "Schedule prompt…",
      group: "Session",
      icon: Clock,
      run: () => setScheduleOpen(true),
    },
    {
      id: "pack",
      label: "Pack session…",
      group: "Session",
      icon: Copy,
      run: () => void handlePack(),
    },
    {
      id: "redact",
      label: "Redact session copy",
      group: "Session",
      icon: Copy,
      run: () => void handleRedact(),
    },
    {
      id: "import-session",
      label: "Import session from another agent…",
      group: "Session",
      icon: FileUp,
      run: () => void handleImportSession(),
    },
    {
      id: "unpack-session",
      label: "Unpack session archive…",
      group: "Session",
      icon: FileUp,
      run: () => void handleUnpackSession(),
    },
    {
      id: "collect-sessions",
      label: "Archive old sessions",
      group: "Session",
      icon: Clock,
      run: () => setCollectConfirm(true),
    },
    {
      id: "rename",
      label: "Rename session…",
      group: "Session",
      icon: Pencil,
      run: () => setRenameOpen(true),
    },
    {
      id: "login",
      label: "Connect a provider…",
      group: "Providers",
      icon: LogIn,
      run: () => setLoginOpen(true),
    },
    {
      id: "mcp",
      label: "Manage MCP servers…",
      group: "Providers",
      icon: Server,
      run: () => setMCPOpen(true),
    },
    {
      id: "model",
      label: "Model & thinking…",
      group: "Preferences",
      icon: Sparkles,
      shortcut: formatCombo(bindings.modelPicker),
      run: () => setModelPickerOpen(true),
    },
    {
      id: "vibe",
      label: "Vibe team…",
      group: "Session",
      icon: Users,
      run: () => setVibeOpen(true),
    },
    {
      id: "collab",
      label: "Live collaboration…",
      group: "Session",
      icon: Share2,
      run: () => setCollabOpen(true),
    },
    {
      id: "security",
      label: "Security scan…",
      group: "Workspace",
      icon: ShieldCheck,
      run: () => setSecurityOpen(true),
    },
    {
      id: "roots",
      label: "Workspace roots…",
      group: "Workspace",
      icon: FolderPlus,
      run: () => setRootsOpen(true),
    },
    {
      id: "palette-amber",
      label: "Palette: Amber",
      group: "Preferences",
      icon: PaletteIcon,
      run: () => void choosePalette("amber"),
    },
    {
      id: "palette-graphite",
      label: "Palette: Graphite",
      group: "Preferences",
      icon: PaletteIcon,
      run: () => void choosePalette("graphite"),
    },
    {
      id: "palette-teal",
      label: "Palette: Teal",
      group: "Preferences",
      icon: PaletteIcon,
      run: () => void choosePalette("teal"),
    },
    {
      id: "palette-ink",
      label: "Palette: Ink",
      group: "Preferences",
      icon: PaletteIcon,
      run: () => void choosePalette("ink"),
    },
    {
      id: "palette-rose",
      label: "Palette: Rose",
      group: "Preferences",
      icon: PaletteIcon,
      run: () => void choosePalette("rose"),
    },
    {
      id: "palette-olive",
      label: "Palette: Olive",
      group: "Preferences",
      icon: PaletteIcon,
      run: () => void choosePalette("olive"),
    },
    {
      id: "palette-plum",
      label: "Palette: Plum",
      group: "Preferences",
      icon: PaletteIcon,
      run: () => void choosePalette("plum"),
    },
    {
      id: "palette-forest",
      label: "Palette: Forest",
      group: "Preferences",
      icon: PaletteIcon,
      run: () => void choosePalette("forest"),
    },
    {
      id: "settings",
      label: "Open settings",
      group: "Preferences",
      icon: Settings2,
      shortcut: formatCombo(bindings.settings),
      run: () => setSettingsOpen(true),
    },
    {
      id: "sidebar",
      label: "Toggle sidebar",
      group: "View",
      icon: PanelLeft,
      shortcut: formatCombo(bindings.toggleSidebar),
      run: toggleSidebar,
    },
    {
      id: "changes",
      label: "Toggle changes panel",
      group: "View",
      icon: PanelRight,
      shortcut: formatCombo(bindings.toggleRight),
      run: toggleRight,
    },
    {
      id: "preview-url",
      label: "Preview web page…",
      group: "View",
      icon: FileUp,
      run: () => setWebPreviewOpen(true),
    },
    {
      id: "pi",
      label: "Check pi installation",
      group: "Help",
      icon: RefreshCw,
      run: async () => {
        const st = await api.checkPi();
        toast(
          st.compatible
            ? t("pi {version} is ready", { version: st.version ?? "" })
            : (st.error ?? t("pi was not found")),
        );
        await load();
      },
    },
    {
      id: "pi-docs",
      label: "Open pi documentation",
      group: "Help",
      icon: HelpCircle,
      run: () => void api.openExternal("https://pi.dev/docs/latest"),
    },
    ...(!insideShell
      ? [
          {
            id: "preview-trust",
            label: "Preview trust dialog",
            group: "Preview",
            icon: Settings2,
            run: () => {
              setTrustInfo({
                path: "/Users/you/Projects/atlas",
                requiresTrust: true,
                resources: [".pi/settings.json", ".pi/extensions/local-tools.ts", ".pi/skills"],
                decision: "undecided",
                source: "none",
                effective: false,
              });
              setTrustOpen(true);
            },
          },
          {
            id: "preview-approval",
            label: "Preview approval dock",
            group: "Preview",
            icon: ShieldAlert,
            run: () => {
              const state = useChat.getState();
              const active = state.activeKey ? state.sessions[state.activeKey] : undefined;
              if (!active?.appId) {
                toast("Open a chat before previewing an approval.");
                return;
              }
              void api.previewApproval(active.appId);
            },
          },
        ]
      : []),
  ];
}
