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
  const loadDraft = useGraphStore((s) => s.loadDraft);

  useEffect(() => {
    // 启动时优先恢复 IndexedDB 草稿（防丢失），无草稿则尝试旧 localStorage（已废弃，无副作用）
    void loadDraft().then((restored) => {
      if (!restored) loadPersisted();
    });
  }, [loadDraft, loadPersisted]);

  // 有未保存改动时，关闭/刷新页面前提示（IndexedDB 草稿已自动暂存，提示是额外防误关）
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (useGraphStore.getState().dirty) {
        e.preventDefault();
        e.returnValue = ''; // Chrome 需要 returnValue
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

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
