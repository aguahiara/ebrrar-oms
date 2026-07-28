import { describe, expect, it } from "vitest";
import {
  previewComboOperationalTreatment,
  type ComboComponentPreviewInput,
} from "../combos";
import type { ComponentType, OperationalTreatment } from "../direct-order-types";

let n = 0;
function c(
  component_type: ComponentType,
  name: string,
  operational_treatment: OperationalTreatment,
  quantity = 1,
): ComboComponentPreviewInput {
  return { id: `c${n++}`, component_type, name_snapshot: name, operational_treatment, quantity };
}

const treatmentOf = (rows: ReturnType<typeof previewComboOperationalTreatment>, name: string) =>
  rows.find((r) => r.name === name)?.treatment;

describe("combo operational-treatment preview", () => {
  it("mixed combo: main anchors, side rides, protein attaches, drink is an add-on", () => {
    const rows = previewComboOperationalTreatment([
      c("main", "Jollof Rice", "kitchen_line"),
      c("side", "Dodo", "kitchen_line"),
      c("protein", "Chicken", "protein_line"),
      c("drink", "Water", "addon_summary"),
    ]);
    expect(treatmentOf(rows, "Jollof Rice")).toBe("anchor_kitchen_line");
    expect(treatmentOf(rows, "Dodo")).toBe("side");
    expect(treatmentOf(rows, "Chicken")).toBe("protein_attachment");
    expect(treatmentOf(rows, "Water")).toBe("structured_addon");
  });

  it("protein-only combo → protein carrier", () => {
    const rows = previewComboOperationalTreatment([c("protein", "Beef", "protein_line", 2)]);
    expect(treatmentOf(rows, "Beef")).toBe("protein_carrier");
  });

  it("side-only combo → side", () => {
    const rows = previewComboOperationalTreatment([c("side", "Dodo", "kitchen_line")]);
    expect(treatmentOf(rows, "Dodo")).toBe("side");
  });

  it("swallow-only combo → swallow", () => {
    const rows = previewComboOperationalTreatment([c("swallow", "Pounded Yam", "kitchen_line")]);
    expect(treatmentOf(rows, "Pounded Yam")).toBe("swallow");
  });

  it("drink-only combo → structured add-on (no kitchen line)", () => {
    const rows = previewComboOperationalTreatment([c("drink", "Malt", "addon_summary", 3)]);
    expect(treatmentOf(rows, "Malt")).toBe("structured_addon");
  });

  it("soup + swallow combo: soup anchors, swallow rides", () => {
    const rows = previewComboOperationalTreatment([
      c("soup", "Egusi Soup", "kitchen_line"),
      c("swallow", "Eba", "kitchen_line"),
    ]);
    expect(treatmentOf(rows, "Egusi Soup")).toBe("anchor_kitchen_line");
    expect(treatmentOf(rows, "Eba")).toBe("swallow");
  });

  it("a kitchen-configured extra becomes another kitchen line", () => {
    const rows = previewComboOperationalTreatment([c("extra", "Peppered Snail", "kitchen_line")]);
    expect(treatmentOf(rows, "Peppered Snail")).toBe("other_kitchen_line");
  });
});
