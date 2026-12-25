// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { createElement } from "react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";

Object.assign(globalThis, { React });

vi.mock("@/components/site-header", () => ({
  SiteHeader: ({ programId }: { programId: string }) =>
    createElement("div", { "data-testid": "site-header" }, programId),
}));

vi.mock("@/components/scene/scene-shell", () => ({
  SceneShell: ({ label }: { label: string; state: string }) =>
    createElement("div", { "data-testid": "scene-shell" }, label),
}));

import LandingPage from "@/app/page";

describe("LandingPage", () => {
  it("renders the full landing composition", () => {
    render(createElement(LandingPage));

    expect(screen.getByRole("link", { name: "Launch demo" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open dashboard" })).toBeInTheDocument();
    expect(screen.queryByText("Chamber / Idle")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("scene-shell")).toHaveLength(1);
    expect(screen.getByTestId("final-chamber-reprise")).toBeInTheDocument();
  });
});
