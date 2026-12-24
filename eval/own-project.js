const path = require('node:path');
const { loadProject } = require('../src/project');

// Cheetah's own design and source: big enough to be realistic, small enough to spare your plan.
async function ownProject() {
  const parts = await Promise.all(['docs/superpowers/specs', 'src'].map((dir) => loadProject(path.join(__dirname, '..', dir))));
  return parts.map((part) => part.text).join('');
}

module.exports = { ownProject };
