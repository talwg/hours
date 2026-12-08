// סנכרון לענן עם Firebase (Google Sign-In + Firestore).
// הנתונים נשמרים תחת users/{uid}/items/{id}. מיזוג: הגרסה עם updatedAt מאוחר יותר מנצחת.
const V = '12.6.0';
const B = `https://www.gstatic.com/firebasejs/${V}/`;

export async function startSync(cfg, api) {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(B + 'firebase-app.js'), import(B + 'firebase-auth.js'), import(B + 'firebase-firestore.js')
  ]);
  const app = initializeApp(cfg);
  const auth = A.getAuth(app);
  let db;
  try { db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) }); }
  catch (e) { db = F.getFirestore(app); }

  let user = null, col = null, unsub = null, deniedMsg = '';
  const status = s => api.onStatus({ ...s, user: user && { email: user.email, name: user.displayName } });
  const clean = o => JSON.parse(JSON.stringify(o));
  // אפליקציה למשתמשת אחת: חשבון שאינו מורשה בכללי האבטחה מנותק מיד
  const onError = e => {
    if (e && e.code === 'permission-denied') {
      deniedMsg = `החשבון ${(user && user.email) || ''} לא מורשה להשתמש באפליקציה. התחברי עם החשבון שלך.`;
      A.signOut(auth);
      return;
    }
    status({ status: 'error', message: e.message });
  };
  const write = (kind, o) => F.setDoc(F.doc(col, o.id), { ...clean(o), kind }).catch(onError);

  A.getRedirectResult(auth).catch(() => { });
  A.onAuthStateChanged(auth, u => {
    user = u;
    if (unsub) { unsub(); unsub = null; }
    if (!u) { col = null; status({ status: 'signedout', message: deniedMsg }); return; }
    deniedMsg = '';
    col = F.collection(db, 'users', u.uid, 'items');
    status({ status: 'connecting' });
    let reconciled = false;
    unsub = F.onSnapshot(col, { includeMetadataChanges: true }, snap => {
      const changes = [];
      snap.docChanges().forEach(ch => {
        if (ch.type === 'removed' || ch.doc.metadata.hasPendingWrites) return;
        const { kind, ...obj } = ch.doc.data();
        changes.push({ kind, obj });
      });
      if (changes.length) api.applyRemote(changes);
      // בפעם הראשונה שמגיעים נתונים מהשרת: מעלים פריטים מקומיים חדשים יותר
      if (!reconciled && !snap.metadata.fromCache) {
        reconciled = true;
        const remote = new Map();
        snap.forEach(d => remote.set(d.id, d.data()));
        for (const [kind, o] of api.allItems()) {
          const r = remote.get(o.id);
          if (!r || (r.updatedAt || 0) < (o.updatedAt || 0)) write(kind, o);
        }
      }
      status({ status: snap.metadata.hasPendingWrites ? 'pending' : snap.metadata.fromCache ? 'offline' : 'ok' });
    }, onError);
  });

  return {
    push(kind, o) { if (col) write(kind, o); },
    async signIn() {
      const p = new A.GoogleAuthProvider();
      p.setCustomParameters({ prompt: 'select_account' });
      try { await A.signInWithPopup(auth, p); }
      catch (e) {
        if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) await A.signInWithRedirect(auth, p);
        else if (e.code !== 'auth/popup-closed-by-user') throw e;
      }
    },
    signOut() { return A.signOut(auth); },
    // התנתקות + מחיקת העותק המקומי של נתוני הענן מהמכשיר
    async wipe() {
      if (unsub) { unsub(); unsub = null; }
      await A.signOut(auth);
      await F.terminate(db);
      await F.clearIndexedDbPersistence(db);
    }
  };
}
