/** Shared plan fixtures for the plan tests (ADR-0063). */

export const task = (id, over = {}) => ({
  id,
  title: `task ${id}`,
  depends_on: [],
  delivers: [],
  serves: [],
  links: {},
  ...over,
});

/** Two phases, three tasks, every rule satisfied. */
export function goodGraph() {
  return {
    requirements: [
      { id: "FR-1", text: "export a report", priority: "must" },
      { id: "FR-2", text: "email the report", priority: "should" },
      { id: "NFR-1", text: "under 2 s", priority: "must" },
    ],
    criteria: [
      { id: "AC-1", title: "export works", covers: ["FR-1"] },
      { id: "AC-2", title: "email works", covers: ["FR-2"] },
    ],
    phases: [
      {
        id: "P1",
        name: "skeleton",
        goal: "export end to end",
        exit: ["AC-1"],
        rollback: "revert the PR",
        tasks: [
          task("P1.T1", { serves: [] }),
          task("P1.T2", { depends_on: ["P1.T1"], delivers: ["AC-1"], serves: ["FR-1"] }),
        ],
      },
      {
        id: "P2",
        name: "email",
        goal: "send it",
        exit: ["AC-2"],
        rollback: "disable the job",
        tasks: [task("P2.T1", { depends_on: ["P1.T2"], delivers: ["AC-2"], serves: ["FR-2"] })],
      },
    ],
  };
}
