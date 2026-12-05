import { useEffect } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { useGraphStore } from './store/graphStore';
import { Toolbar } from './components/panel/Toolbar';
import { InfoPanel } from './components/panel/InfoPanel';
import { EditorCanvas } from './components/editor/EditorCanvas';
import { setupShortcuts } from './shortcuts';
import { editor } from './api/publicApi';
import './index.css';

function App() {
  const loadPersisted = useGraphStore((s) => s.loadPersisted);

  useEffect(() => {
    loadPersisted();
  }, [loadPersisted]);

  useEffect(() => {
    const cleanup = setupShortcuts();
    void editor;
    return cleanup;
  }, []);

  return (
    <ReactFlowProvider>
      <div className="app-layout">
        <Toolbar />
        <div className="app-body">
          <EditorCanvas />
          <InfoPanel />
        </div>
      </div>
    </ReactFlowProvider>
  );
}

export default App;
