import { Security, type ScanResult } from "../mygo";
import { insideShell } from "./api-env";

export const securityApi = {
  async securityFindings(workspace: string): Promise<ScanResult> {
    if (!insideShell) {
      return {
        workspace,
        scope: "",
        scannedAt: "",
        files: 0,
        open: 0,
        dismissed: 0,
        findings: [],
      };
    }
    return Security.findings(workspace);
  },
  async securityModelScan(workspace: string, scope: string): Promise<ScanResult> {
    if (!insideShell) return securityApi.securityScan(workspace, scope);
    return Security.modelScan(workspace, scope);
  },
  async securityScan(workspace: string, scope: string): Promise<ScanResult> {
    if (!insideShell) {
      return {
        workspace,
        scope,
        scannedAt: new Date().toISOString(),
        files: 12,
        open: 2,
        dismissed: 0,
        findings: [
          {
            id: "mock-high",
            rule: "github-token",
            severity: "high",
            title: "GitHub token",
            message: "A GitHub token appears in the file.",
            file: "src/config.ts",
            line: 4,
            excerpt: 'token: "[REDACTED]"',
            status: "open",
            firstSeen: new Date().toISOString(),
            lastSeen: new Date().toISOString(),
          },
          {
            id: "mock-medium",
            rule: "raw-html",
            severity: "medium",
            title: "Unsanitized HTML sink",
            message: "Rendering raw HTML can introduce cross-site scripting.",
            file: "src/view.tsx",
            line: 18,
            excerpt: "dangerouslySetInnerHTML={{ __html: value }}",
            status: "open",
            firstSeen: new Date().toISOString(),
            lastSeen: new Date().toISOString(),
          },
        ],
      };
    }
    return Security.scan(workspace, scope);
  },
  async securityDismiss(workspace: string, id: string): Promise<ScanResult> {
    if (!insideShell) {
      return securityApi.securityFindings(workspace);
    }
    return Security.dismiss(workspace, id);
  },
  async securityExport(workspace: string, format: string): Promise<string> {
    if (!insideShell) return `/tmp/security.${format}`;
    return Security.export(workspace, format);
  },
};
