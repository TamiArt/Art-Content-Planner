import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import type { AppData, Post, Idea, Painting, Service, Offer, MonthlyPlan } from '../types';
import { loadAppData, saveAppData, exportToJSON, importFromJSON, getDefaultAppData } from '../utils/storage';
import { mergeAppData } from '../utils/mergeAppData';
import { reconcileSnapshots, type ConflictChoice } from '../utils/syncReconcile';
import { commitMonthlyPlan } from '../utils/planner';
import { convertIdeaToPost, type IdeaPostIntent } from '../utils/ideaConversion';
import { readPendingSync, writePendingSync, clearPendingSync } from '../utils/pendingSync';
import {
  applySyncDeleted,
  clearSyncDeleted,
  fromSyncData,
  loadSyncDeleted,
  markSyncDeleted,
  mergeSyncDeleted,
  saveSyncDeleted,
  toSyncData,
  type SyncDeleteCollection,
  type SyncDeleted,
} from '../utils/syncTombstones';
import { authApi, syncApi, type AccountUser, type ApiError } from '../utils/syncApi';

interface AppContextValue {
  data: AppData;
  user: AccountUser | null;
  authLoading: boolean;
  backendAvailable: boolean | null;
  localMode: boolean;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
  syncConflict: string[];
  syncNotice: string;
  retrySync: () => void;
  resolveSyncConflict: (choice: ConflictChoice) => void;
  continueLocally: () => void;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  updateData: (updates: Partial<AppData>) => void;
  addPost: (post: Post) => void;
  addPosts: (posts: Post[]) => void;
  updatePost: (id: string, updates: Partial<Post>) => void;
  deletePost: (id: string) => void;
  deletePosts: (ids: string[]) => void;
  addIdea: (idea: Idea) => void;
  convertIdea: (id:string,intent:IdeaPostIntent)=>Post;
  updateIdea: (id: string, updates: Partial<Idea>) => void;
  deleteIdea: (id: string) => void;
  addPainting: (painting: Painting) => void;
  updatePainting: (id: string, updates: Partial<Painting>) => void;
  deletePainting: (id: string) => void;
  addService: (service: Service) => void;
  updateService: (id: string, updates: Partial<Service>) => void;
  deleteService: (id: string) => void;
  addOffer: (offer: Offer) => void;
  updateOffer: (id: string, updates: Partial<Offer>) => void;
  deleteOffer: (id: string) => void;
  addMonthlyPlan: (plan: MonthlyPlan) => void;
  approveMonthlyPlan: (plan: MonthlyPlan, posts: Post[]) => void;
  exportData: () => void;
  previewImport: (file: File) => Promise<AppData>;
  replaceData: (imported: AppData) => void;
  mergeData: (imported: AppData) => void;
  resetData: () => void;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export const AppProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [data, setData] = useState<AppData>(getDefaultAppData());
  const [user, setUser] = useState<AccountUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [backendAvailable, setBackendAvailable] = useState<boolean | null>(null);
  const [localMode, setLocalMode] = useState(false);
  const [syncStatus, setSyncStatus] = useState<AppContextValue['syncStatus']>('idle');
  const revision = useRef(0);
  const syncReady = useRef(false);
  const skipNextSave = useRef(false);
  const localChangeId = useRef(0);
  const syncedChangeId = useRef(0);
  const deletedRef = useRef<SyncDeleted>(loadSyncDeleted());
  const baseRef = useRef<AppData|null>(null);
  const [syncAttempt,setSyncAttempt] = useState(0);
  const [syncNotice,setSyncNotice] = useState('');
  const [syncConflict,setSyncConflict] = useState<string[]>([]);
  const conflictRef = useRef<{remote:AppData; revision:number; deleted:SyncDeleted}|null>(null);
  const generation = useRef(0);
  const rebaseAttempts=useRef(0);
  const inFlight=useRef(false);
  const queued=useRef(false);
  const latestData=useRef(data);
  latestData.current=data;
  const retrySync = () => {rebaseAttempts.current=0;setSyncAttempt(n=>n+1);};
  const resetSyncSession=()=>{generation.current++;baseRef.current=null;conflictRef.current=null;setSyncConflict([]);setSyncNotice('');inFlight.current=false;queued.current=false;skipNextSave.current=false;rebaseAttempts.current=0;};


  const persistDeleted = (deleted: SyncDeleted) => {
    deletedRef.current = deleted;
    saveSyncDeleted(deleted);
  };

  const rememberDeleted = (collection: SyncDeleteCollection, ids: string[]) => {
    persistDeleted(markSyncDeleted(deletedRef.current, collection, ids));
  };

  useEffect(() => {
    const loaded = loadAppData();
    setData(applySyncDeleted(loaded, deletedRef.current));
    authApi.me()
      .then(({ user: activeUser }) => {
        setBackendAvailable(true);
        return connectAccount(activeUser, loaded);
      })
      .catch((error: ApiError) => {
        setBackendAvailable(error.status === 401);
        setAuthLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!user || !syncReady.current || !baseRef.current) return;
    if (skipNextSave.current) {skipNextSave.current=false;return;}
    const changeId=++localChangeId.current;
    const accountGeneration=generation.current;
    const accountId=user.id;
    const active=()=>generation.current===accountGeneration;
    // Preserve the pending edit across reloads, including the baseline needed for conflict resolution.
    if(!writePendingSync(accountId,{base:baseRef.current,local:data,deleted:deletedRef.current})){
      setSyncNotice('Браузер не смог сохранить локальную очередь. Не закрывайте приложение до подтверждения сервером; при отсутствии сети сделайте экспорт.');
    }
    if(conflictRef.current){setSyncStatus('error');return;}
    setSyncStatus(navigator.onLine?'syncing':'offline');
    if(!navigator.onLine)return;
    const timer=window.setTimeout(async()=>{
      if(!active())return;
      if(inFlight.current){queued.current=true;return;}
      inFlight.current=true;
      const baseline=baseRef.current!;
      try {
        const result=await syncApi.save(toSyncData(data,deletedRef.current),revision.current);
        if(!active())return;
        revision.current=result.revision;baseRef.current=data;rebaseAttempts.current=0;
        if(changeId===localChangeId.current){
          syncedChangeId.current=changeId;clearPendingSync(accountId);setSyncStatus('synced');
          setSyncNotice(note=>note.startsWith('Браузер не смог сохранить')?'':note);
        }else{
          writePendingSync(accountId,{base:data,local:latestData.current,deleted:deletedRef.current});
        }
      } catch(error) {
        if(!active())return;
        if((error as ApiError).status!==409){setSyncStatus(navigator.onLine?'error':'offline');return;}
        try{
          if(++rebaseAttempts.current>3){setSyncStatus('error');return;}
          const remote=await syncApi.load();
          if(!active()||changeId!==localChangeId.current)return;
          if(!remote.data)throw new Error('Remote snapshot missing');
          const parsed=fromSyncData(remote.data);
          const mergedDeleted=mergeSyncDeleted(deletedRef.current,parsed.deleted);
          const result=reconcileSnapshots(baseline,data,parsed.data);
          if(result.occupiedSlots)setSyncNotice(`Другой клиент занял слоты месячного плана: ${result.occupiedSlots}. При выборе моих значений новые карточки сохранятся без даты; при выборе серверных — будут пропущены.`);
          if(result.conflicts.length){
            conflictRef.current={remote:parsed.data,revision:remote.revision,deleted:mergedDeleted};
            setSyncConflict(result.conflicts);setSyncStatus('error');return;
          }
          // Rebase the local changes on the current remote snapshot, then save by CAS.
          // The next render serializes the fresh merged snapshot; no stale second PUT.
          const merged=applySyncDeleted(result.data,mergedDeleted);
          persistDeleted(mergedDeleted);revision.current=remote.revision;baseRef.current=parsed.data;
          writePendingSync(accountId,{base:parsed.data,local:merged,deleted:mergedDeleted});
          setData(merged);saveAppData(merged);
        }catch{if(active())setSyncStatus(navigator.onLine?'error':'offline');}
      } finally {
        if(active()){inFlight.current=false;if(queued.current){queued.current=false;setSyncAttempt(n=>n+1);}}
      }
    },700);
    return()=>window.clearTimeout(timer);
  },[data,user,syncAttempt]);

  useEffect(()=>{
    if(!user)return;
    const accountGeneration=generation.current;
    let refreshing=false;
    const refresh=async()=>{
      if(!navigator.onLine)return setSyncStatus('offline');
      if(refreshing||inFlight.current||conflictRef.current||localChangeId.current!==syncedChangeId.current)return;
      refreshing=true;
      const startRevision=revision.current;
      const startChange=localChangeId.current;
      const startData=latestData.current;
      try{
        const remote=await syncApi.load();
        if(generation.current!==accountGeneration||startChange!==localChangeId.current||startRevision!==revision.current||startData!==latestData.current||inFlight.current)return;
        if(remote.data&&remote.revision>startRevision){
          const parsed=fromSyncData(remote.data);
          const mergedDeleted=mergeSyncDeleted(deletedRef.current,parsed.deleted);
          const next=applySyncDeleted(parsed.data,mergedDeleted);
          persistDeleted(mergedDeleted);revision.current=remote.revision;baseRef.current=next;
          skipNextSave.current=true;setData(next);saveAppData(next);
        }
        setSyncStatus('synced');
      }catch{if(generation.current===accountGeneration)setSyncStatus('error');}
      finally{refreshing=false;}
    };
    const interval=window.setInterval(()=>void refresh(),15000);
    const onFocus=()=>void refresh();
    const onOnline=()=>{if(localChangeId.current!==syncedChangeId.current)retrySync();else void refresh();};
    window.addEventListener('focus',onFocus);window.addEventListener('online',onOnline);
    return()=>{window.clearInterval(interval);window.removeEventListener('focus',onFocus);window.removeEventListener('online',onOnline);};
  },[user]);

  const resolveSyncConflict=(choice:ConflictChoice)=>{
    const conflict=conflictRef.current;
    if(!conflict||!baseRef.current||!user)return;
    const merged=applySyncDeleted(reconcileSnapshots(baseRef.current,latestData.current,conflict.remote,choice).data,conflict.deleted);
    persistDeleted(conflict.deleted);baseRef.current=conflict.remote;revision.current=conflict.revision;
    conflictRef.current=null;setSyncConflict([]);rebaseAttempts.current=0;
    writePendingSync(user.id,{base:conflict.remote,local:merged,deleted:conflict.deleted});
    setData(merged);saveAppData(merged);
  };

  const connectAccount = async (activeUser: AccountUser, localData: AppData) => {
    setAuthLoading(true);
    resetSyncSession();
    try {
      const remote=await syncApi.load();
      revision.current=remote.revision;localChangeId.current=0;syncedChangeId.current=0;
      if(remote.data){
        const parsed=fromSyncData(remote.data);
        const pending=readPendingSync(activeUser.id);
        baseRef.current=parsed.data;
        persistDeleted(parsed.deleted);
        if(pending){
          const mergedDeleted=mergeSyncDeleted(parsed.deleted,pending.deleted);
          const result=reconcileSnapshots(pending.base,pending.local,parsed.data);
          if(result.occupiedSlots)setSyncNotice(`Другой клиент занял слоты месячного плана: ${result.occupiedSlots}. При выборе моих значений новые карточки сохранятся без даты; при выборе серверных — будут пропущены.`);
          if(result.conflicts.length){
            baseRef.current=pending.base;
            conflictRef.current={remote:parsed.data,revision:remote.revision,deleted:mergedDeleted};
            setSyncConflict(result.conflicts);
            persistDeleted(pending.deleted);setData(pending.local);saveAppData(pending.local);
            setSyncStatus('error');
          }else{
            const merged=applySyncDeleted(result.data,mergedDeleted);
            persistDeleted(mergedDeleted);setData(merged);saveAppData(merged);setSyncStatus('syncing');
          }
        }else{
          skipNextSave.current=true;setData(parsed.data);saveAppData(parsed.data);setSyncStatus('synced');
        }
      }else{
        const owner=localStorage.getItem('art-content-planner-cache-owner');
        const local=owner && owner!==String(activeUser.id) ? getDefaultAppData() : applySyncDeleted(localData,deletedRef.current);
        if(owner && owner!==String(activeUser.id))persistDeleted({});
        const saved=await syncApi.save(toSyncData(local,deletedRef.current),0);
        revision.current=saved.revision;baseRef.current=local;skipNextSave.current=true;setData(local);setSyncStatus('synced');
      }
      localStorage.setItem('art-content-planner-cache-owner',String(activeUser.id));
      setUser(activeUser);setBackendAvailable(true);setLocalMode(false);syncReady.current=true;
    } finally {setAuthLoading(false);}
  };

  const continueLocally = () => {
    resetSyncSession();
    syncReady.current = false;
    revision.current = 0;
    localChangeId.current = 0;
    syncedChangeId.current = 0;
    setUser(null);
    setLocalMode(true);
    setSyncStatus('idle');
  };

  const login = async (email: string, password: string) => {
    const result = await authApi.login(email, password);
    setBackendAvailable(true);
    await connectAccount(result.user, loadAppData());
  };

  const register = async (email: string, password: string) => {
    const result = await authApi.register(email, password);
    setBackendAvailable(true);
    await connectAccount(result.user, loadAppData());
  };

  const logout = async () => {
    if(user && (inFlight.current || localChangeId.current!==syncedChangeId.current) && !window.confirm('Есть несинхронизированные изменения. Если локальная очередь недоступна, изменения могут быть потеряны. Выйти?'))return;
    await authApi.logout();
    resetSyncSession();
    syncReady.current = false;
    revision.current = 0;
    localChangeId.current = 0;
    syncedChangeId.current = 0;
    deletedRef.current = {};
    clearSyncDeleted();
    localStorage.removeItem('art-content-planner-cache-owner');
    setUser(null);
    setSyncStatus('idle');
    const empty = getDefaultAppData();
    setData(empty);
    saveAppData(empty);
  };

  const store = (next: AppData): AppData => {
    try {saveAppData(next);} catch(error) {if(!user)throw error;}
    return next;
  };

  const updateData = (updates: Partial<AppData>) => setData((current) => store({ ...current, ...updates }));

  const addPosts = (posts: Post[]) => setData(current=>{
    const known=new Set(current.posts.map(p=>p.id));
    const additions=posts.filter(p=>{if(known.has(p.id))return false;known.add(p.id);return true;});
    return additions.length?store({...current,posts:[...current.posts,...additions]}):current;
  });
  const addPost = (post:Post)=>addPosts([post]);
  const convertIdea=(id:string,intent:IdeaPostIntent)=>{
    const converted=convertIdeaToPost(latestData.current,id,intent);
    if(converted.data!==latestData.current)setData(current=>store(convertIdeaToPost(current,id,intent).data));
    return converted.post;
  };
  const updatePost = (id: string, updates: Partial<Post>) => setData((current) => store({
    ...current,
    posts: current.posts.map((post) => (post.id === id ? { ...post, ...updates, id:post.id } : post)),
  }));
  const deletePost = (id: string) => {
    rememberDeleted('posts', [id]);
    setData((current) => store(applySyncDeleted(current,deletedRef.current)));
  };
  const deletePosts = (ids: string[]) => {
    rememberDeleted('posts', ids);
    setData((current) => store(applySyncDeleted(current,deletedRef.current)));
  };

  const addIdea = (idea: Idea) => setData((current) => store({ ...current, ideas: [...current.ideas, idea] }));
  const updateIdea = (id: string, updates: Partial<Idea>) => setData((current) => store({
    ...current,
    ideas: current.ideas.map((idea) => (idea.id === id ? { ...idea, ...updates, id:idea.id, convertedToPostId:idea.convertedToPostId } : idea)),
  }));
  const deleteIdea = (id: string) => {
    rememberDeleted('ideas', [id]);
    setData((current) => store({ ...current, ideas: current.ideas.filter((idea) => idea.id !== id) }));
  };

  const addPainting = (painting: Painting) => setData((current) => store({ ...current, paintings: [...current.paintings, painting] }));
  const updatePainting = (id: string, updates: Partial<Painting>) => setData((current) => store({
    ...current,
    paintings: current.paintings.map((painting) => (painting.id === id ? { ...painting, ...updates } : painting)),
  }));
  const deletePainting = (id: string) => {
    rememberDeleted('paintings', [id]);
    setData((current) => store({ ...current, paintings: current.paintings.filter((painting) => painting.id !== id) }));
  };

  const addService = (service: Service) => setData((current) => store({ ...current, services: [...current.services, service] }));
  const updateService = (id: string, updates: Partial<Service>) => setData((current) => store({
    ...current,
    services: current.services.map((service) => (service.id === id ? { ...service, ...updates } : service)),
  }));
  const deleteService = (id: string) => {
    rememberDeleted('services', [id]);
    setData((current) => store({ ...current, services: current.services.filter((service) => service.id !== id) }));
  };

  const addOffer = (offer: Offer) => setData((current) => store({ ...current, offers: [...current.offers, offer] }));
  const updateOffer = (id: string, updates: Partial<Offer>) => setData((current) => store({
    ...current,
    offers: current.offers.map((offer) => (offer.id === id ? { ...offer, ...updates } : offer)),
  }));
  const deleteOffer = (id: string) => {
    rememberDeleted('offers', [id]);
    setData((current) => store({ ...current, offers: current.offers.filter((offer) => offer.id !== id) }));
  };

  const addMonthlyPlan = (plan: MonthlyPlan) => setData((current) => store({ ...current, monthlyPlans: [...current.monthlyPlans, plan] }));
  const approveMonthlyPlan = (plan: MonthlyPlan, posts:Post[]) => setData(current=>{const next=commitMonthlyPlan(current,plan,posts);return next===current?current:store(next);});

  const exportData = () => exportToJSON(data);
  const previewImport = (file: File) => importFromJSON(file);

  const replaceData = (imported: AppData) => {
    deletedRef.current = {};
    clearSyncDeleted();
    saveAppData(imported);
    setData(imported);
  };

  const mergeData = (imported: AppData) => {
    const merged = applySyncDeleted(mergeAppData(data, imported), deletedRef.current);
    saveAppData(merged);
    setData(merged);
  };

  const resetData = () => {
    rememberDeleted('posts', data.posts.map((item) => item.id));
    rememberDeleted('ideas', data.ideas.map((item) => item.id));
    rememberDeleted('paintings', data.paintings.map((item) => item.id));
    rememberDeleted('services', data.services.map((item) => item.id));
    rememberDeleted('offers', data.offers.map((item) => item.id));
    const empty = getDefaultAppData();
    setData(empty);
    saveAppData(empty);
  };

  return (
    <AppContext.Provider value={{
      data,
      user,
      authLoading,
      backendAvailable,
      localMode,
      syncStatus,
      syncConflict,
      syncNotice,
      retrySync,
      resolveSyncConflict,
      continueLocally,
      login,
      register,
      logout,
      updateData,
      addPost,
      addPosts,
      updatePost,
      deletePost,
      deletePosts,
      addIdea,
      convertIdea,
      updateIdea,
      deleteIdea,
      addPainting,
      updatePainting,
      deletePainting,
      addService,
      updateService,
      deleteService,
      addOffer,
      updateOffer,
      deleteOffer,
      addMonthlyPlan,
      approveMonthlyPlan,
      exportData,
      previewImport,
      replaceData,
      mergeData,
      resetData,
    }}>
      {children}
    </AppContext.Provider>
  );
};

export const useAppContext = (): AppContextValue => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useAppContext must be used within AppProvider');
  return context;
};
