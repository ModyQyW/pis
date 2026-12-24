import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Combobox } from "./combobox";
import { Field, TextInput, Textarea } from "./field";
import { Select } from "./select";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe("Field label wiring and control accessibility", () => {
  it("connects Field label htmlFor to TextInput, Textarea, Select, and Combobox", async () => {
    await act(async () => {
      root.render(
        <div>
          <Field label="Name">
            <TextInput value="PiS" onChange={() => {}} />
          </Field>
          <Field label="Notes">
            <Textarea value="Body" onChange={() => {}} />
          </Field>
          <Field label="Mode">
            <Select
              ariaLabel="Mode"
              value="smart"
              onValueChange={() => {}}
              options={[
                { value: "smart", label: "Smart" },
                { value: "ask", label: "Ask" },
              ]}
            />
          </Field>
          <Field label="Provider">
            <Combobox
              ariaLabel="Provider"
              emptyLabel="No providers"
              value={{ value: "anthropic", label: "Anthropic" }}
              onValueChange={() => {}}
              options={[
                { value: "anthropic", label: "Anthropic" },
                { value: "openai", label: "OpenAI" },
              ]}
            />
          </Field>
        </div>,
      );
    });

    const labels = [...container.querySelectorAll("label")];
    expect(labels).toHaveLength(4);
    for (const label of labels) {
      const targetId = label.getAttribute("for");
      expect(targetId).toBeTruthy();
      const control = targetId ? document.getElementById(targetId) : null;
      expect(control).not.toBeNull();
    }
  });

  it("preserves an explicit id on Select and Combobox instead of overwriting it", async () => {
    await act(async () => {
      root.render(
        <div>
          <Field label="Mode">
            <Select
              id="custom-select-id"
              ariaLabel="Mode"
              value="smart"
              onValueChange={() => {}}
              options={[{ value: "smart", label: "Smart" }]}
            />
          </Field>
          <Field label="Provider">
            <Combobox
              id="custom-combo-id"
              ariaLabel="Provider"
              emptyLabel="No providers"
              value={{ value: "anthropic", label: "Anthropic" }}
              onValueChange={() => {}}
              options={[{ value: "anthropic", label: "Anthropic" }]}
            />
          </Field>
        </div>,
      );
    });

    const labels = [...container.querySelectorAll("label")];
    expect(labels[0]?.getAttribute("for")).toBe("custom-select-id");
    expect(document.getElementById("custom-select-id")?.getAttribute("role")).toBe("combobox");
    expect(labels[1]?.getAttribute("for")).toBe("custom-combo-id");
    expect(document.getElementById("custom-combo-id")?.tagName).toBe("INPUT");
  });

  it("opens Select with keyboard ArrowDown and updates selection on Enter", async () => {
    const onValueChange = vi.fn();
    await act(async () => {
      root.render(
        <Field label="Approval mode">
          <Select
            ariaLabel="Approval mode"
            value="smart"
            onValueChange={onValueChange}
            options={[
              { value: "smart", label: "Smart" },
              { value: "ask", label: "Ask" },
              { value: "allow", label: "Allow" },
            ]}
          />
        </Field>,
      );
    });

    const trigger = container.querySelector<HTMLElement>('[role="combobox"]');
    expect(trigger).not.toBeNull();

    await act(async () => {
      trigger?.focus();
      trigger?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });

    const listbox = document.body.querySelector<HTMLElement>('[role="listbox"]');
    expect(listbox).not.toBeNull();
    expect(document.body.querySelectorAll('[role="option"]').length).toBe(3);

    await act(async () => {
      const target = (document.activeElement as HTMLElement | null) ?? listbox;
      target?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    await act(async () => {
      const target = (document.activeElement as HTMLElement | null) ?? listbox;
      target?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });

    expect(onValueChange).toHaveBeenCalledWith("ask");
  });

  it("navigates Combobox options with keyboard ArrowDown, Enter, and Escape", async () => {
    const onValueChange = vi.fn();
    await act(async () => {
      root.render(
        <Field label="Model">
          <Combobox
            ariaLabel="Model"
            emptyLabel="No models"
            value={null}
            onValueChange={onValueChange}
            placeholder="Pick model"
            options={[
              { value: "claude-sonnet", label: "Claude Sonnet", detail: "anthropic" },
              { value: "gpt-5", label: "GPT-5", detail: "openai" },
            ]}
          />
        </Field>,
      );
    });

    const input = container.querySelector<HTMLInputElement>("input");
    expect(input).not.toBeNull();

    await act(async () => {
      input?.focus();
      input?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(document.body.querySelectorAll('[role="option"]').length).toBe(2);

    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });

    expect(onValueChange).toHaveBeenCalledWith({
      value: "gpt-5",
      label: "GPT-5",
      detail: "openai",
    });

    // Reopen and dismiss with Escape without emitting another selection.
    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(document.body.querySelectorAll('[role="option"]').length).toBe(2);

    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.body.querySelectorAll('[role="option"]').length).toBe(0);
    expect(onValueChange).toHaveBeenCalledTimes(1);
  });
});
