// Every setting's default. state.json starts from these.
export const DEFAULTS = Object.freeze({
  enabled: true,
  mode: 'compact',            // word | compact | minimal
  blocks: 'summarize',        // point | summarize | readout
  voice: 'af_heart',
  speed: 1.35,
  volume: 100,                // percent
  pauseMs: 80,
  trim: 'tight',              // off | gentle | tight
  keepEndMs: 30,
  shortReplyAsIs: true,
  shortReplyWords: 40,
  stopOnType: true,
  newChats: 'off',
  updates: false,             // speak Claude's in-between messages while it works            // off | on: whether a new chat starts speaking
  newReply: 'replace',        // replace | queue
  pieceSentences: '1then2',   // step 2 gate (test/gate-results.json): fastest, never ran dry
  leadIn: true,               // gate tripped (median first audio 4.1 s > 2.5 s): read the reply's first sentence while Haiku works
});
