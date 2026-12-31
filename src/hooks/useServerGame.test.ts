// @vitest-environment jsdom
import type { GameAction } from "@/hooks/useGameState";
import { GAME_API_ENDPOINTS, SERVER_SESSION_KEY } from "@/lib/constants";
import { buildStartResponse } from "@/test/mocks/gameResponses";
import { server } from "@/test/mocks/server";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useServerGame } from "./useServerGame";

vi.mock("sonner", () => ({
  toast: { warning: vi.fn(), info: vi.fn(), error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/lib/sounds", () => ({
  playThinking: vi.fn(),
  playSuspense: vi.fn(),
}));

vi.mock("@/lib/analytics", () => ({
  trackGameStart: vi.fn(),
  trackGameEnd: vi.fn(),
  trackServerError: vi.fn(),
}));

const sessionStore: Record<string, string> = {};
vi.stubGlobal("sessionStorage", {
  getItem: vi.fn((key: string) => sessionStore[key] ?? null),
  setItem: vi.fn((key: string, value: string) => {
    sessionStore[key] = value;
  }),
  removeItem: vi.fn((key: string) => {
    delete sessionStore[key];
  }),
});

const dispatch = vi.fn<(action: GameAction) => void>();

beforeEach(() => {
  dispatch.mockReset();
  vi.clearAllMocks();
  for (const key of Object.keys(sessionStore)) delete sessionStore[key];
});

describe("useServerGame", () => {
  it("initializes with null session ID and zero counts", () => {
    const { result } = renderHook(() => useServerGame(dispatch));
    expect(result.current.serverSessionId).toBeNull();
    expect(result.current.serverRemaining).toBe(0);
    expect(result.current.serverTotal).toBe(0);
  });

  describe("startServerGame", () => {
    it("starts a game and dispatches actions", async () => {
      server.use(
        http.post(GAME_API_ENDPOINTS.start, () =>
          HttpResponse.json(buildStartResponse({
            sessionId: "sess-123",
            question: { id: "q1", text: "Is human?", attribute: "isHuman" },
            reasoning: {
              why: "test",
              impact: "50%",
              remaining: 10,
              confidence: 50,
              topCandidates: [],
            },
            totalCharacters: 100,
          })),
        ),
      );

      const { result } = renderHook(() => useServerGame(dispatch));

      await act(async () => {
        await result.current.startServerGame([], "medium");
      });

      expect(dispatch).toHaveBeenCalledWith({
        type: "SET_THINKING",
        isThinking: true,
      });
      expect(dispatch).toHaveBeenCalledWith({
        type: "START_GAME",
        characters: [],
      });
      expect(dispatch).toHaveBeenCalledWith(
        expect.objectContaining({ type: "SET_QUESTION" }),
      );
      expect(result.current.serverSessionId).toBe("sess-123");
      expect(result.current.serverTotal).toBe(100);
    });

    it("handles start failure gracefully", async () => {
      const { toast } = await import("sonner");
      server.use(
        http.post(
          GAME_API_ENDPOINTS.start,
          () => new HttpResponse(null, { status: 500 }),
        ),
      );

      const { result } = renderHook(() => useServerGame(dispatch));

      await act(async () => {
        await result.current.startServerGame([], "medium");
      });

      expect(toast.error).toHaveBeenCalled();
      expect(dispatch).toHaveBeenCalledWith(
        expect.objectContaining({ type: "NAVIGATE", phase: "welcome" }),
      );
    });
  });

  describe("handleServerAnswer", () => {
    it("dispatches next question on question response", async () => {
      // First start a game to get a session ID
      server.use(
        http.post(GAME_API_ENDPOINTS.start, () => HttpResponse.json(buildStartResponse())),
      );

      const { result } = renderHook(() => useServerGame(dispatch));
      await act(async () => {
        await result.current.startServerGame([], "medium");
      });

      dispatch.mockClear();
      server.use(
        http.post(GAME_API_ENDPOINTS.answer, () =>
          HttpResponse.json({
            type: "question",
            question: { id: "q2", text: "Q2", attribute: "canFly" },
            reasoning: {
              why: "next",
              impact: "30%",
              remaining: 7,
              confidence: 30,
              topCandidates: [],
            },
            remaining: 7,
            readiness: {
              trigger: "insufficient_data",
              blockedByRejectCooldown: false,
              rejectCooldownRemaining: 0,
              aliveCount: 7,
              questionsRemaining: 10,
            },
          }),
        ),
      );

      await act(async () => {
        await result.current.handleServerAnswer("yes");
      });

      expect(dispatch).toHaveBeenCalledWith(
        expect.objectContaining({ type: "SET_QUESTION" }),
      );
      expect(result.current.serverReadiness).toEqual(
        expect.objectContaining({
          trigger: "insufficient_data",
          blockedByRejectCooldown: false,
          aliveCount: 7,
          questionsRemaining: 10,
        }),
      );
    });

    it("dispatches MAKE_GUESS on guess response", async () => {
      server.use(
        http.post(GAME_API_ENDPOINTS.start, () => HttpResponse.json(buildStartResponse())),
      );

      const { result } = renderHook(() => useServerGame(dispatch));
      await act(async () => {
        await result.current.startServerGame([], "medium");
      });

      dispatch.mockClear();
      server.use(
        http.post(GAME_API_ENDPOINTS.answer, () =>
          HttpResponse.json({
            type: "guess",
            character: {
              id: "mario",
              name: "Mario",
              category: "video-games",
              imageUrl: null,
            },
            confidence: 95,
            remaining: 1,
          }),
        ),
      );

      await act(async () => {
        await result.current.handleServerAnswer("yes");
      });

      expect(dispatch).toHaveBeenCalledWith(
        expect.objectContaining({ type: "MAKE_GUESS" }),
      );
    });

    it("handles contradiction response", async () => {
      server.use(
        http.post(GAME_API_ENDPOINTS.start, () => HttpResponse.json(buildStartResponse())),
      );

      const { result } = renderHook(() => useServerGame(dispatch));
      await act(async () => {
        await result.current.startServerGame([], "medium");
      });

      dispatch.mockClear();
      server.use(
        http.post(GAME_API_ENDPOINTS.answer, () =>
          HttpResponse.json({
            type: "contradiction",
            message: "Contradictory answers",
            question: { id: "q1", text: "Q1", attribute: "isHuman" },
            reasoning: {
              why: "",
              impact: "",
              remaining: 10,
              confidence: 0,
              topCandidates: [],
            },
          }),
        ),
      );

      await act(async () => {
        await result.current.handleServerAnswer("yes");
      });

      expect(dispatch).toHaveBeenCalledWith({ type: "UNDO_LAST_ANSWER" });
    });

    it("handles answer failure", async () => {
      const { toast } = await import("sonner");
      server.use(
        http.post(GAME_API_ENDPOINTS.start, () => HttpResponse.json(buildStartResponse())),
      );

      const { result } = renderHook(() => useServerGame(dispatch));
      await act(async () => {
        await result.current.startServerGame([], "medium");
      });

      dispatch.mockClear();
      vi.mocked(toast.error).mockClear();
      server.use(http.post(GAME_API_ENDPOINTS.answer, () => HttpResponse.error()));

      await act(async () => {
        await result.current.handleServerAnswer("yes");
      });

      expect(toast.error).toHaveBeenCalled();
      expect(dispatch).toHaveBeenCalledWith({ type: "UNDO_LAST_ANSWER" });
    });
  });

  describe("postServerResult", () => {
    it("posts result and clears session", async () => {
      server.use(
        http.post(GAME_API_ENDPOINTS.start, () => HttpResponse.json(buildStartResponse())),
      );
      const fetchSpy = vi.spyOn(globalThis, "fetch");

      const { result } = renderHook(() => useServerGame(dispatch));
      await act(async () => {
        await result.current.startServerGame([], "medium");
      });

      await act(async () => {
        result.current.postServerResult(true);
        // postServerResult defers the fetch via runWhenIdle (setTimeout fallback in jsdom)
        await new Promise((r) => setTimeout(r, 0));
      });

      expect(fetchSpy).toHaveBeenLastCalledWith(
        GAME_API_ENDPOINTS.result,
        expect.objectContaining({ method: "POST" }),
      );
    });

    it.each([true, false])("reloads the daily challenge only after a daily game (%s)", async (dailyRecorded) => {
      server.use(
        http.post(GAME_API_ENDPOINTS.start, () => HttpResponse.json(buildStartResponse())),
        http.post(GAME_API_ENDPOINTS.result, () => HttpResponse.json({ success: true, dailyRecorded })),
      );
      const onDailyRecorded = vi.fn();
      const { result } = renderHook(() => useServerGame(dispatch, onDailyRecorded));
      await act(async () => {
        await result.current.startServerGame([], "medium");
      });

      await act(async () => {
        result.current.postServerResult(true);
        await new Promise((r) => setTimeout(r, 50));
      });

      expect(onDailyRecorded).toHaveBeenCalledTimes(dailyRecorded ? 1 : 0);
    });
  });

  describe("submitPostGameFeedback", () => {
    it("throws when no completed session exists", async () => {
      const { result } = renderHook(() => useServerGame(dispatch));

      await expect(
        result.current.submitPostGameFeedback(5, "Great game"),
      ).rejects.toThrow("No completed session available for feedback");
    });

    it("posts feedback for the last completed session", async () => {
      server.use(
        http.post(GAME_API_ENDPOINTS.start, () =>
          HttpResponse.json(buildStartResponse({
            sessionId: "sess-feedback",
          })),
        ),
      );
      const fetchSpy = vi.spyOn(globalThis, "fetch");

      const { result } = renderHook(() => useServerGame(dispatch));
      await act(async () => {
        await result.current.startServerGame([], "medium");
      });

      await act(async () => {
        result.current.postServerResult(true);
        await new Promise((r) => setTimeout(r, 0));
      });

      await act(async () => {
        await result.current.submitPostGameFeedback(4, "  Nice pacing  ");
      });

      const lastCall = fetchSpy.mock.calls[fetchSpy.mock.calls.length - 1] as [
        string,
        RequestInit,
      ];
      const [url, options] = lastCall;
      expect(url).toBe(GAME_API_ENDPOINTS.feedback);
      expect(options.method).toBe("POST");
      expect(options.body).toContain('"sessionId":"sess-feedback"');
      expect(options.body).toContain('"rating":4');
      expect(options.body).toContain('"feedbackText":"Nice pacing"');
    });
  });

  describe("auto-resume", () => {
    it("resumes from saved session on mount", async () => {
      sessionStore[SERVER_SESSION_KEY] = "saved-sess";
      server.use(
        http.post(GAME_API_ENDPOINTS.resume, () =>
          HttpResponse.json({
            expired: false,
            question: { id: "q1", text: "Q1", attribute: "isHuman" },
            reasoning: {
              why: "test",
              impact: "50%",
              remaining: 5,
              confidence: 50,
              topCandidates: [],
            },
            remaining: 5,
            totalCharacters: 10,
            questionCount: 3,
            answers: [],
          }),
        ),
      );

      renderHook(() => useServerGame(dispatch));

      await waitFor(() => {
        expect(dispatch).toHaveBeenCalledWith({
          type: "START_GAME",
          characters: [],
          guessCount: 0,
        });
      });
    });

    it("clears session on expired resume", async () => {
      sessionStore[SERVER_SESSION_KEY] = "expired-sess";
      server.use(
        http.post(GAME_API_ENDPOINTS.resume, () =>
          HttpResponse.json({ expired: true }),
        ),
      );

      renderHook(() => useServerGame(dispatch));

      await waitFor(() => {
        expect(sessionStore[SERVER_SESSION_KEY]).toBeUndefined();
      });
    });
  });
});
