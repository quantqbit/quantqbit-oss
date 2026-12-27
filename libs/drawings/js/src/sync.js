/**
 * Multi-chart drawing synchronization hub.
 * Synchronizes additions, edits, removals, undo/redo, and clears across any number
 * of DrawingStore instances without infinite echo loops.
 */

export function createDrawingSyncGroup(initialStores = []) {
  const members = new Map();
  let syncing = false;

  const attach = (store) => {
    if (!store || typeof store.subscribe !== 'function' || members.has(store)) return () => {};
    const unsub = store.subscribe((event) => {
      if (syncing || event.type === 'select' || event.type === 'timeframe' || event.type === 'cancel_tx') return;
      syncing = true;
      try {
        members.forEach((_, peer) => {
          if (peer === store) return;
          if (event.origin === peer.id) return;
          peer.replaceAll(event.drawings, { origin: event.origin, recordHistory: false });
        });
      } finally {
        syncing = false;
      }
    });
    members.set(store, unsub);
    return () => {
      const fn = members.get(store);
      if (fn) {
        fn();
        members.delete(store);
      }
    };
  };

  for (let i = 0; i < initialStores.length; i += 1) {
    attach(initialStores[i]);
  }

  return {
    add: attach,
    remove: (store) => {
      const fn = members.get(store);
      if (fn) {
        fn();
        members.delete(store);
      }
    },
    size: () => members.size,
    destroy: () => {
      members.forEach((unsub) => unsub());
      members.clear();
    },
  };
}

