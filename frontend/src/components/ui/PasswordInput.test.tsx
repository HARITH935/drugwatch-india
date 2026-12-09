import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PasswordInput } from "./PasswordInput";

function renderInForm() {
  render(
    <form onSubmit={(event) => event.preventDefault()}>
      <label htmlFor="password">Password</label>
      <PasswordInput id="password" name="password" />
      <button type="submit">Log in</button>
    </form>,
  );
  return screen.getByLabelText("Password") as HTMLInputElement;
}

describe("PasswordInput", () => {
  it("starts hidden", () => {
    expect(renderInForm().type).toBe("password");
    expect(screen.getByRole("button", { name: "Show password" })).toBeDefined();
  });

  it("shows the password, then hides it again, and says which it will do next", () => {
    const input = renderInForm();

    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(input.type).toBe("text");

    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(input.type).toBe("password");
  });

  it("never sends the form itself", () => {
    renderInForm();
    expect(screen.getByRole("button", { name: "Show password" }).getAttribute("type")).toBe(
      "button",
    );
  });

  it("hides the password again when the form is sent", () => {
    const input = renderInForm();
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));

    fireEvent.submit(input.form!);
    expect(input.type).toBe("password");
  });
});
