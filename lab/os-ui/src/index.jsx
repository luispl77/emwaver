/* Mount bridge for EMWaver's @kernel/ui-react workspace chat inside lab/ui/index.html. */
import './styles.css';
import { createRoot } from 'react-dom/client';
import { AgentPane } from './AgentPane.jsx';

let root = null;
let mountEl = null;
let currentProps = {};

function render() {
  if (!root) return;
  root.render(<AgentPane {...currentProps} />);
}

window.EmwaverAgentUI = {
  mount(el, props = {}) {
    if (!el) return;
    if (root && mountEl !== el) {
      root.unmount();
      root = null;
    }
    mountEl = el;
    currentProps = { ...props };
    if (!root) {
      root = createRoot(el);
    }
    render();
  },
  update(props = {}) {
    currentProps = { ...currentProps, ...props };
    render();
  },
  unmount() {
    if (root) {
      root.unmount();
      root = null;
    }
    mountEl = null;
    currentProps = {};
  },
};
