/**
 * Loads the desktop modules (renderer/desktop/**) at the end of the page. The order matters.
 */
module.exports = ({ patchEdge }) => {
// ---------------------------------------------------------------------------
// 7. Desktop add-on scripts (auto-update modal + policy bootstrap).
// ---------------------------------------------------------------------------
patchEdge('desktop scripts before </body>', '</body>',
`  <script src="desktop/ui/icons.js"></script>
  <script src="desktop/ui/update-dialog.js"></script>
  <script src="desktop/ui/model-menu.js"></script>
  <script src="desktop/artifact/parse.js"></script>
  <script src="desktop/artifact/panel.js"></script>
  <script src="desktop/files/documents.js"></script>
  <script src="desktop/agent/tools.js"></script>
  <script src="desktop/agent/approval.js"></script>
  <script src="desktop/agent/activity.js"></script>
  <script src="desktop/ai/connection.js"></script>
  <script src="desktop/ai/delegate.js"></script>
  <script src="desktop/ai/orchestrator.js"></script>
  <script src="desktop/ai/cron.js"></script>
  <script src="desktop/ai/sketch.js"></script>
  <script src="desktop/ai/learn.js"></script>
  <script src="desktop/ai/memory.js"></script>
  <script src="desktop/ai/studio.js"></script>
  <script src="desktop/ai/studio-app.js"></script>
  <script src="desktop/remote/remote-lan.js"></script>
  <script src="desktop/chat/voice.js"></script>
  <script src="assets/vendor/marked.umd.js"></script>
  <script src="assets/vendor/purify.min.js"></script>
  <script src="desktop/chat/markdown.js"></script>
  <script src="desktop/chat/commands.js"></script>
  <script src="desktop/chat/stream-render.js"></script>
  <script src="desktop/ui/layout-guard.js"></script>
  <script src="desktop/agent/core-client.js"></script>
  <script src="desktop/agent/follow-up.js"></script>
  <script src="desktop/pet/studio.js"></script>
</body>`, 'last');
};
