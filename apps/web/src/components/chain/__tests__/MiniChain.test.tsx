import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MiniChain } from "../MiniChain";

describe("MiniChain", () => {
  it("describes every node state for screen readers", () => {
    render(<MiniChain nodes={[{ id: "us2y_up", state: "resolved_yes" }, { id: "dxy_up", state: "open" }]} />);
    const img = screen.getByRole("img");
    expect(img.getAttribute("aria-label")).toMatch(/^us2y_up: .+, dxy_up: .+$/);
  });
});
