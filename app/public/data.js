// Synthetic in-memory meeting data for the attendee prototype; not a member directory.
const SAMPLE_DATA = {
  club: {
    id: 'doral-tm',
    name: 'Doral Toastmasters',
  },

  meeting: {
    id: 'meeting-1',
    clubId: 'doral-tm',
    status: 'active', // 'ready' | 'active' | 'finished'
    preparedSpeakers: [
      { id: 'demo-speaker-1', name: 'Sample Speaker One', role: 'Prepared Speaker' },
      { id: 'demo-speaker-2', name: 'Sample Speaker Two', role: 'Prepared Speaker' },
    ],
    toastmaster: { id: 'demo-toastmaster', name: 'Sample Toastmaster', role: 'Toastmaster' },
    topicsmaster: { id: 'demo-topicsmaster', name: 'Sample Topicsmaster', role: 'Topicsmaster' },
    generalEvaluator: { id: 'demo-general-evaluator', name: 'Sample General Evaluator', role: 'General Evaluator' },
    evaluators: [
      { id: 'demo-evaluator-1', name: 'Sample Evaluator One' },
      { id: 'demo-evaluator-2', name: 'Sample Evaluator Two' },
    ],
    tableTopicsParticipants: [
      { id: 'demo-guest-1', name: 'Sample Guest', isGuest: true },
      { id: 'demo-speaker-1', name: 'Sample Speaker One', isGuest: false },
    ],
  },

  votingCategories: [
    { id: 'best-speaker', name: 'Best Speaker', winnerField: 'bestSpeaker' },
    { id: 'best-evaluator', name: 'Best Evaluator', winnerField: 'bestEvaluator' },
    { id: 'best-table-topics', name: 'Best Table Topics Speaker', winnerField: 'bestTableTopics' },
  ],
};
