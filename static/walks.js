// 로그인 계정의 걸음 합계를 트랜잭션으로 변경하고 모든 기기에 전파한다.
export function connectWalks(firebase, db, user, events) {
  const reference = firebase.doc(db, 'firstStepWalks', user.uid);
  let active = true;
  let ready = false;
  let epoch = 'initial';
  const emit = detail => {
    if (active) events.dispatchEvent(new CustomEvent('first-step:walk-state', {detail}));
  };
  const empty = () => ({previous: 0, tasks: {}, epoch: 'initial'});
  const valid = data => data && Number.isSafeInteger(data.previous) && data.previous >= 0 &&
    typeof data.epoch === 'string' && data.tasks && typeof data.tasks === 'object' && !Array.isArray(data.tasks) &&
    Object.entries(data.tasks).every(([title, count]) =>
      title.trim() && Array.from(title).length <= 1000 && Number.isSafeInteger(count) && count > 0);
  const unsubscribe = firebase.onSnapshot(reference, {includeMetadataChanges: true}, snapshot => {
    const data = snapshot.exists() ? snapshot.data() : empty();
    if (!valid(data)) {
      ready = false;
      emit({ready:false, message:'저장한 걸음 기록의 형식을 확인하지 못했어요.'});
      return;
    }
    ready = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
    epoch = data.epoch;
    emit({data, ready, message: ready ? '같은 계정의 모든 기기와 걸음 기록을 동기화했어요.'
      : '서버 연결을 확인하고 있어요. 연결 후 걸음을 기록할 수 있어요.'});
  }, () => {
    ready = false;
    emit({ready: false, message: '걸음 기록을 불러오지 못했어요. 인터넷 연결과 Firestore의 걸음 기록 규칙을 확인해 주세요.'});
  });

  async function transact(operation, id, imported) {
    if (!active || !ready) throw new Error('walk-not-ready');
    const expectedEpoch = epoch;
    const marker = id ? firebase.doc(db, 'firstStepWalks', user.uid, 'operations', id) : null;
    await firebase.runTransaction(db, async transaction => {
      const snapshot = await transaction.get(reference);
      const priorOperation = marker ? await transaction.get(marker) : null;
      if (!active) throw new Error('walk-account-changed');
      const data = snapshot.exists() ? snapshot.data() : empty();
      if (!valid(data)) throw new Error('invalid-walk-history');
      if (data.epoch !== expectedEpoch) throw new Error('walk-history-cleared');
      if (priorOperation?.exists()) return;
      operation(data);
      if (!valid(data)) throw new Error('invalid-walk-history');
      transaction.set(reference, data);
      if (marker) transaction.set(marker, {done: true});
    });
    if (active && imported) emit({imported: true});
  }

  const controller = {
    change(task, delta, id) {
      return transact(data => {
        const count = (Object.hasOwn(data.tasks, task) ? data.tasks[task] : 0) + delta;
        if (count < 0) throw new Error('walk-count-changed');
        // 태스크 제목이 "__proto__"여도 일반 데이터로 취급한다.
        const tasks = new Map(Object.entries(data.tasks));
        if (count) tasks.set(task, count);
        else tasks.delete(task);
        data.tasks = Object.fromEntries(tasks);
      }, id);
    },
    importHistory(history, id) {
      return transact(data => {
        data.previous += history.previous;
        const tasks = new Map(Object.entries(data.tasks));
        for (const [title, count] of history.tasks) tasks.set(title, (tasks.get(title) ?? 0) + count);
        data.tasks = Object.fromEntries(tasks);
      }, 'import-' + id, true);
    },
    clear() {
      return transact(data => {
        data.tasks = {};
        data.previous = 0;
        data.epoch = events.crypto.randomUUID();
      });
    },
  };
  events.dispatchEvent(new CustomEvent('first-step:walk-connection', {detail: controller}));
  return () => {
    active = false;
    unsubscribe();
  };
}
