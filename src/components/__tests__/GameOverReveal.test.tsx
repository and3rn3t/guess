// @vitest-environment jsdom
import { GameOverReveal } from "@/components/GameOver/GameOverReveal";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";

const ROBINS = [
  { id: "robin-tv", name: "Robin", category: "tv-shows", imageUrl: "/api/images/robin-tv/profile.webp" },
  { id: "robin-film", name: "Robin", category: "movies", imageUrl: null },
];

async function type(name: string): Promise<void> {
  await userEvent.type(screen.getByPlaceholderText("Character name…"), name);
  await userEvent.click(screen.getByRole("button", { name: "Submit" }));
}

describe("GameOverReveal", () => {
  beforeAll(() => {
    // jsdom has no layout, so it cannot scroll
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("lets the player pick when several characters could be meant", async () => {
    const onReveal = vi
      .fn()
      .mockResolvedValueOnce({ found: false, candidates: ROBINS })
      .mockResolvedValueOnce({ found: true, characterName: "Robin", attributesFilled: 2, candidates: [] });
    render(<GameOverReveal onReveal={onReveal} />);

    await type("Robin");
    expect(screen.queryByText(/in my database yet/)).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: /Robin Movies/ }));

    expect(onReveal).toHaveBeenNthCalledWith(1, "Robin", undefined);
    expect(onReveal).toHaveBeenNthCalledWith(2, "Robin", "robin-film");
    expect(await screen.findByText(/fill in 2 attributes/)).toBeInTheDocument();
  });

  it("sends null for none of these", async () => {
    const onReveal = vi
      .fn()
      .mockResolvedValueOnce({ found: false, candidates: ROBINS })
      .mockResolvedValueOnce({ found: false, candidates: [] });
    render(<GameOverReveal onReveal={onReveal} />);

    await type("Robin");
    await userEvent.click(await screen.findByRole("button", { name: "None of these" }));

    expect(onReveal).toHaveBeenLastCalledWith("Robin", null);
    expect(await screen.findByText(/in my database yet/)).toBeInTheDocument();
  });

  it("drops the choices when the name changes", async () => {
    render(<GameOverReveal onReveal={vi.fn().mockResolvedValue({ found: false, candidates: ROBINS })} />);

    await type("Robin");
    await screen.findByText("Which one did you mean?");
    await userEvent.type(screen.getByPlaceholderText("Character name…"), " Hood");
    expect(screen.queryByText("Which one did you mean?")).not.toBeInTheDocument();
  });

  it("says when it did not save, and allows another try", async () => {
    const onReveal = vi
      .fn()
      .mockRejectedValueOnce(new Error("429"))
      .mockResolvedValueOnce({ found: true, characterName: "Robin", candidates: [] });
    render(<GameOverReveal onReveal={onReveal} />);

    await type("Robin");
    expect(await screen.findByRole("alert")).toHaveTextContent("That didn't save");
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText(/Got it/)).toBeInTheDocument();
  });
});
