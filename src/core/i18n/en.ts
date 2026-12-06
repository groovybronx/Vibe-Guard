export const enMessages = {
  'radar.secrets.publicEnv.risk':
    'Risk: A secret variable uses a public prefix (NEXT_PUBLIC_ or VITE_) exposed to the browser.',
  'radar.secrets.publicEnv.impact':
    'Impact: The secret is embedded into the public JavaScript bundle and visible to every visitor.',
  'radar.secrets.publicEnv.ruleDesc':
    'Secret exposed through a public frontend environment variable.',
  'radar.secrets.publicEnv.action':
    'Rename the variable without a public prefix and move the call to a server API route.',
  'radar.costLoops.missingDeps.risk':
    'Risk: This network or AI call inside useEffect has no dependency array.',
  'radar.costLoops.missingDeps.impact':
    'Impact: It runs on every React render and can trigger an infinite loop and spike your API bill.',
  'radar.costLoops.missingDeps.ruleDesc': 'Network call in useEffect without a dependency array.',
  'radar.costLoops.missingDeps.action': 'Add an explicit dependency array (e.g. `[]` or `[id]`).',
  'radar.costLoops.mutatedDep.risk':
    'Risk: This useEffect triggers a network call while mutating its own dependency (`{dep}`).',
  'radar.costLoops.mutatedDep.impact':
    'Impact: Every response re-triggers the effect in a continuous loop, causing uncontrolled API calls.',
  'radar.costLoops.mutatedDep.ruleDesc':
    "Mutation of dependency '{dep}' inside a useEffect containing a network call.",
  'radar.costLoops.mutatedDep.action':
    "Remove '{dep}' from dependencies or move the call outside this effect.",
  'snapshot.error.notRepo': 'The current workspace does not contain a Git repository.',
  'snapshot.error.rollbackFailed': 'Git rollback failed.',
} as const;

export type MessageKey = keyof typeof enMessages;
export type Messages = Record<MessageKey, string>;
