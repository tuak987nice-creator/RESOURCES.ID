// Supabase client will be loaded dynamically only when needed.
let createClient = null;

// 1. Definisikan Fungsi toRoman di paling atas agar aman dari hoisting rujukan
function toRoman(num) {
    if (num <= 0 || isNaN(num)) return "-";
    const lookup = {M:1000,CM:900,D:500,CD:400,C:100,XC:90,L:50,XL:40,X:10,IX:9,V:5,IV:4,I:1};
    let roman = '';
    let tempNum = num;
    for (let i in lookup) {
        while (tempNum >= lookup[i]) {
            roman += i;
            tempNum -= lookup[i];
        }
    }
    return roman;
}

// Global State & Storage Keys
const STORAGE_STATE = 'haul_tracker_blue_dynamic_state';
const STORAGE_SESSION = 'haul_tracker_blue_dynamic_session';
const STORAGE_SYNC_QUEUE = 'haul_tracker_blue_dynamic_sync_queue';
const SUPABASE_TABLE = 'hauling_state';
const SUPABASE_STATE_ROW = 'current_state';

let state = {
    global: {
        date: new Date().toISOString().split('T')[0],
        shift: '1',
        startTime: '07:00',
        endTime: '19:00'
    },
    sections: [
        {
            id: 'sec-pb-1',
            type: 'PIT - BARGE',
            title: 'PIT - BARGE (Tongkang A)',
            barge: { name: 'BG. Makmur I', contractor: 'LMJ', commence: '', castoff: '', capacity: 7500 },
            dtList: []
        },
        {
            id: 'sec-pe-1',
            type: 'PIT - EFO',
            title: 'PIT - EFO (Stockpile Utama)',
            dtList: []
        },
        {
            id: 'sec-eb-1',
            type: 'EFO - BARGE',
            title: 'EFO - BARGE (Tongkang B)',
            barge: { name: 'BG. Makmur II', contractor: 'EAP', commence: '', castoff: '', capacity: 7500 },
            dtList: []
        }
    ],
    archives: []
};

let session = { loggedIn: false, user: '' };
let currentTab = 'tab-input';
let mitraChartInstance = null;
let routePieChartInstance = null;
let selectedDtIdForDetail = null;
let selectedSectionIdForDetail = null;

// Supabase State Variables
let useSupabase = false;
let supabase = null;
let supabaseUrl = 'https://sagesawshnbwvwccnnbq.supabase.co';
let supabaseAnonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNhZ2VzYXdzaG5id3Z3Y2NubmJxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODExMjkzMjgsImV4cCI6MjA5NjcwNTMyOH0.LKqIqJLOabwmktn0j85PvHm7e_UqjiU5nNadHG5hwQQ';

let syncPollingInterval = null;
let lastSyncTime = 0;
const SYNC_THROTTLE_MS = 3000; // Debounce sync requests

// Custom Dialog utilities
let onConfirmCallback = null;

function showConfirm(title, msg, onConfirm) {
    document.getElementById('confirm-title').innerText = title;
    document.getElementById('confirm-msg').innerText = msg;
    onConfirmCallback = onConfirm;
    document.getElementById('confirm-modal').classList.remove('hidden');
    document.getElementById('confirm-modal').classList.add('flex');
}

document.getElementById('confirm-btn-cancel').onclick = function() {
    document.getElementById('confirm-modal').classList.add('hidden');
    document.getElementById('confirm-modal').classList.remove('flex');
    onConfirmCallback = null;
};

document.getElementById('confirm-btn-yes').onclick = function() {
    document.getElementById('confirm-modal').classList.add('hidden');
    document.getElementById('confirm-modal').classList.remove('flex');
    if (onConfirmCallback) {
        onConfirmCallback();
    }
    onConfirmCallback = null;
};

function showAlert(title, msg, isError = false) {
    document.getElementById('alert-title').innerText = title;
    document.getElementById('alert-msg').innerText = msg;
    const icon = document.getElementById('alert-icon');
    if (isError) {
        icon.className = "inline-flex items-center justify-center w-12 h-12 rounded-full bg-red-500/20 text-red-400";
        icon.innerHTML = '<i class="fa-solid fa-circle-xmark text-xl"></i>';
    } else {
        icon.className = "inline-flex items-center justify-center w-12 h-12 rounded-full bg-blue-500/20 text-cyan-400";
        icon.innerHTML = '<i class="fa-solid fa-info-circle text-xl"></i>';
    }
    document.getElementById('alert-modal').classList.remove('hidden');
    document.getElementById('alert-modal').classList.add('flex');
}

function closeAlertModal() {
    document.getElementById('alert-modal').classList.add('hidden');
    document.getElementById('alert-modal').classList.remove('flex');
}

// On Load initialization
window.addEventListener('load', async () => {
    loadSession();
    loadState(); // Immediate offline load to prevent blank screen
    checkNetworkStatus();
    
    // Online event: sync queued changes immediately
    window.addEventListener('online', async () => {
        checkNetworkStatus();
        console.log('🌐 Kembali Online - Sinkronisasi dimulai...');
        if (useSupabase) {
            await processSyncQueue();
            await loadStateFromSupabase();
        }
    });
    
    // Offline event: stop polling
    window.addEventListener('offline', () => {
        checkNetworkStatus();
        console.log('📵 Offline - Perubahan tersimpan lokal');
        clearSyncPolling();
    });

    const supabaseReady = await initSupabase();
    if (supabaseReady && navigator.onLine) {
        await loadStateFromSupabase();
        startSyncPolling();
    } else {
        renderAll();
    }
});

function checkNetworkStatus() {
    const el = document.getElementById('connection-status');
    if (navigator.onLine) {
        const statusText = useSupabase ? 'Sinkron DB (Online)' : 'Lokal (Online)';
        el.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-500 animate-ping"></span> ${statusText}`;
        el.className = "flex items-center gap-1 text-xs px-2.5 py-1 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded-lg";
    } else {
        el.innerHTML = '<span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span> Offline Mode';
        el.className = "flex items-center gap-1 text-xs px-2.5 py-1 bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded-lg";
    }
}

// Sign in anonymously first, then bind realtime snapshot listener
async function initAuthAndSync() {
    try {
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
            await signInWithCustomToken(auth, __initial_auth_token);
        } else {
            await signInAnonymously(auth);
        }
        
        onAuthStateChanged(auth, (user) => {
            if (user) {
                setupFirestoreSync(user.uid);
            }
        });
    } catch (err) {
        console.error("Firestore Auth failure, degraded to local persistence:", err);
        renderAll();
    }
}

// Realtime Firestore synchronization (RULE 1 & RULE 3 applied)
function setupFirestoreSync(uid) {
    const docRef = doc(db, 'artifacts', appId, 'public', 'data', 'hauling_state', 'current_state');
    
    onSnapshot(docRef, (docSnap) => {
        if (docSnap.exists()) {
            const cloudState = docSnap.data();
            
            // SMART REFRESH/AUTO-ARCHIVE GUARDRAIL:
            // Jika tanggal cloud berbeda dengan tanggal hari ini di HP lokal, 
            // pemicu pengarsipan otomatis agar aman dari kerusakan/overlap data
            const todayLocal = new Date().toISOString().split('T')[0];
            if (cloudState.global && cloudState.global.date !== todayLocal) {
                console.log("Tanggal berganti! Melakukan auto-arsip otomatis.");
                autoArchiveAndShift(cloudState);
            } else {
                state = cloudState;
                localStorage.setItem(STORAGE_STATE, JSON.stringify(state));
                renderAll();
                if (currentTab === 'tab-data') renderArchiveAndHistory();
                if (currentTab === 'tab-analytics') renderAnalyticsAndCharts();
            }
        } else {
            // First time sync, push local state to Firestore
            saveStateToFirestore(state);
        }
    }, (error) => {
        console.error("Firestore Sync error, fallback to local:", error);
    });
}

// Auto-archiver when date changes
function autoArchiveAndShift(oldState) {
    let totalRits = 0;
    let totalTons = 0;
    let closedBargeNames = [];

    oldState.sections.forEach(sec => {
        const secRits = sec.dtList.reduce((sum, d) => sum + d.rits.length, 0);
        totalRits += secRits;
        totalTons += (secRits * 20);
        if (sec.barge && sec.barge.name) {
            closedBargeNames.push(sec.barge.name);
        }
    });

    const archiveEntry = {
        date: oldState.global.date,
        shift: oldState.global.shift,
        unitCount: oldState.sections.reduce((sum, s) => sum + s.dtList.length, 0),
        totalRits,
        totalTons,
        bargeClosed: closedBargeNames.join(' / ') || '-'
    };

    // Push archives
    state.archives = oldState.archives || [];
    state.archives.unshift(archiveEntry);

    // Clean state for the new day
    state.sections = oldState.sections;
    state.sections.forEach(sec => {
        sec.dtList = [];
        if (sec.barge) {
            sec.barge.commence = '';
            sec.barge.castoff = '';
        }
    });

    // Set to current local date
    state.global.date = new Date().toISOString().split('T')[0];
    state.global.shift = '1';

    saveState();
}

function loadSession() {
    const saved = localStorage.getItem(STORAGE_SESSION);
    if (saved) session = JSON.parse(saved);
    toggleAuthView();
}

function saveSession() {
    localStorage.setItem(STORAGE_SESSION, JSON.stringify(session));
}

function toggleAuthView() {
    const login = document.getElementById('login-screen');
    const app = document.getElementById('app-screen');
    if (session.loggedIn) {
        login.classList.add('hidden');
        app.classList.remove('hidden');
    } else {
        login.classList.remove('hidden');
        app.classList.add('hidden');
    }
}

function handleLogin(e) {
    e.preventDefault();
    const user = document.getElementById('login-username').value.trim();
    const pass = document.getElementById('login-password').value.trim();

    if (user.toLowerCase() === 'admin' && pass === 'admin123') {
        session = { loggedIn: true, user: 'Administrator' };
        saveSession();
        toggleAuthView();
        renderAll();
    } else {
        const err = document.getElementById('login-error');
        if (err) err.classList.remove('hidden');
    }
}

function logout() {
    showConfirm('Keluar', 'Apakah Anda ingin keluar dari aplikasi?', () => {
        session = { loggedIn: false, user: '' };
        saveSession();
        toggleAuthView();
    });
}

function loadState() {
    const saved = localStorage.getItem(STORAGE_STATE);
    if (saved) {
        state = JSON.parse(saved);
    }
    
    // Sync UI parameters
    document.getElementById('global-date').value = state.global.date;
    document.getElementById('global-shift').value = state.global.shift;
    document.getElementById('global-start-time').value = state.global.startTime;
    document.getElementById('global-end-time').value = state.global.endTime;
}

async function initSupabase() {
    if (!supabaseUrl || !supabaseAnonKey) return false;

    if (supabase) return true;

    try {
        if (!createClient) {
            const module = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.31.0/dist/supabase.js');
            createClient = module.createClient;
        }

        supabase = createClient(supabaseUrl, supabaseAnonKey);
        useSupabase = true;
        return true;
    } catch (err) {
        console.error('Supabase init failed:', err);
        useSupabase = false;
        return false;
    }
}

async function loadStateFromSupabase() {
    if (!useSupabase || !navigator.onLine) return;

    try {
        const { data, error } = await supabase.from(SUPABASE_TABLE).select('state').eq('id', SUPABASE_STATE_ROW).single();
        if (error && error.code !== 'PGRST116') {
            console.error('Supabase read error:', error);
            return;
        }

        if (data?.state) {
            state = data.state;
            localStorage.setItem(STORAGE_STATE, JSON.stringify(state));
            renderAll();
            if (currentTab === 'tab-data') renderArchiveAndHistory();
            if (currentTab === 'tab-analytics') renderAnalyticsAndCharts();
        } else {
            await saveStateToSupabase(state);
        }
    } catch (err) {
        console.error('Supabase load failed:', err);
    }
}

async function saveStateToSupabase(stateData) {
    if (!useSupabase) return;

    try {
        const payload = { id: SUPABASE_STATE_ROW, state: stateData };
        const { error } = await supabase.from(SUPABASE_TABLE).upsert(payload, { onConflict: 'id' });
        if (error) {
            console.error('Supabase save error:', error);
        }
    } catch (err) {
        console.error('Supabase save failed:', err);
    }
}

function saveState() {
    // 1. Always save to localStorage (offline safety)
    localStorage.setItem(STORAGE_STATE, JSON.stringify(state));
    
    // 2. Try sync immediately if online
    if (useSupabase) {
        if (navigator.onLine) {
            saveStateToSupabase(state).catch(() => {
                // If sync fails, add to queue
                addToSyncQueue(state);
            });
        } else {
            // Offline: add to sync queue for later
            addToSyncQueue(state);
        }
    }
}

function addToSyncQueue(stateData) {
    let queue = [];
    try {
        const saved = localStorage.getItem(STORAGE_SYNC_QUEUE);
        if (saved) queue = JSON.parse(saved);
    } catch (err) {
        console.error('Queue parse error:', err);
    }
    
    queue.push({
        timestamp: Date.now(),
        state: stateData
    });
    
    localStorage.setItem(STORAGE_SYNC_QUEUE, JSON.stringify(queue));
    console.log(`📦 Perubahan di-queue (${queue.length} item) - akan sinkron saat online`);
}

async function processSyncQueue() {
    if (!useSupabase || !navigator.onLine) return;
    
    try {
        let queue = [];
        const saved = localStorage.getItem(STORAGE_SYNC_QUEUE);
        if (!saved) return;
        
        queue = JSON.parse(saved);
        if (queue.length === 0) return;
        
        console.log(`🔄 Sinkronisasi ${queue.length} perubahan offline...`);
        
        for (const item of queue) {
            await saveStateToSupabase(item.state);
        }
        
        // Clear queue after successful sync
        localStorage.removeItem(STORAGE_SYNC_QUEUE);
        console.log('✅ Semua perubahan offline berhasil disinkronkan!');
    } catch (err) {
        console.error('Sync queue process error:', err);
    }
}

function startSyncPolling() {
    if (syncPollingInterval) return;
    
    syncPollingInterval = setInterval(async () => {
        if (navigator.onLine && useSupabase) {
            const now = Date.now();
            if (now - lastSyncTime > SYNC_THROTTLE_MS) {
                lastSyncTime = now;
                await processSyncQueue();
            }
        }
    }, 5000); // Check every 5 seconds
    
    console.log('⏰ Polling sinkronisasi dimulai');
}

function clearSyncPolling() {
    if (syncPollingInterval) {
        clearInterval(syncPollingInterval);
        syncPollingInterval = null;
        console.log('⏰ Polling sinkronisasi dihentikan');
    }
}

function saveGlobalSettings() {
    state.global.date = document.getElementById('global-date').value;
    state.global.shift = document.getElementById('global-shift').value;
    state.global.startTime = document.getElementById('global-start-time').value;
    state.global.endTime = document.getElementById('global-end-time').value;
    saveState();
    renderAll();
}

// Section Toggle (Accordion)
function toggleSectionAccordion(secId) {
    const el = document.getElementById(secId);
    const icon = document.getElementById('icon-' + secId);
    if (el.classList.contains('hidden')) {
        el.classList.remove('hidden');
        icon.style.transform = 'rotate(0deg)';
    } else {
        el.classList.add('hidden');
        icon.style.transform = 'rotate(-90deg)';
    }
}

// MODAL DYNAMIC SECTION FUNCTIONS
function openAddSectionModal() {
    document.getElementById('new-section-title').value = '';
    document.getElementById('add-section-modal').classList.remove('hidden');
    document.getElementById('add-section-modal').classList.add('flex');
}

function closeAddSectionModal() {
    document.getElementById('add-section-modal').classList.add('hidden');
    document.getElementById('add-section-modal').classList.remove('flex');
}

function addSectionSubmit() {
    const type = document.getElementById('new-section-type').value;
    let title = document.getElementById('new-section-title').value.trim();
    
    if (!title) {
        title = `${type} - Baru`;
    }

    const newSec = {
        id: 'sec-' + Date.now() + '-' + Math.floor(Math.random() * 100),
        type: type,
        title: title,
        dtList: []
    };

    if (type === 'PIT - BARGE' || type === 'EFO - BARGE') {
        newSec.barge = {
            name: 'BG. BARU',
            contractor: type === 'PIT - BARGE' ? 'LMJ' : 'EAP',
            commence: '',
            castoff: '',
            capacity: 7500
        };
    }

    state.sections.push(newSec);
    saveState();
    closeAddSectionModal();
    renderAll();
    showAlert('Seksi Ditambahkan', `Seksi "${title}" berhasil didefinisikan!`);
}

function removeSection(secId, title) {
    showConfirm('Hapus Seksi Kerja', `Apakah Anda yakin ingin menghapus seksi "${title}"? Seluruh data Dump Truck di seksi ini akan ikut terhapus.`, () => {
        state.sections = state.sections.filter(s => s.id !== secId);
        saveState();
        renderAll();
        showAlert('Seksi Dihapus', `Seksi "${title}" berhasil dibersihkan.`);
    });
}

// Dynamic Parameter Saves
function updateDynamicBargeParam(secId, paramName, el) {
    const sec = state.sections.find(s => s.id === secId);
    if (sec && sec.barge) {
        if (paramName === 'capacity') {
            sec.barge[paramName] = parseInt(el.value) || 0;
        } else {
            sec.barge[paramName] = el.value.trim().toUpperCase();
        }
        saveState();
        renderAll();
    }
}

// Tab Switch
function switchTab(tabId) {
    currentTab = tabId;
    document.getElementById('tab-input-content').classList.add('hidden');
    document.getElementById('tab-data-content').classList.add('hidden');
    document.getElementById('tab-analytics-content').classList.add('hidden');

    document.getElementById('btn-tab-input').className = "px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-2 text-slate-400 hover:text-white";
    document.getElementById('btn-tab-data').className = "px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-2 text-slate-400 hover:text-white";
    document.getElementById('btn-tab-analytics').className = "px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-2 text-slate-400 hover:text-white";

    if (tabId === 'tab-input') {
        document.getElementById('tab-input-content').classList.remove('hidden');
        document.getElementById('btn-tab-input').className = "px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-2 text-cyan-400 bg-blue-900/60";
    } else if (tabId === 'tab-data') {
        document.getElementById('tab-data-content').classList.remove('hidden');
        document.getElementById('btn-tab-data').className = "px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-2 text-cyan-400 bg-blue-900/60";
        renderArchiveAndHistory();
    } else if (tabId === 'tab-analytics') {
        document.getElementById('tab-analytics-content').classList.remove('hidden');
        document.getElementById('btn-tab-analytics').className = "px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-2 text-cyan-400 bg-blue-900/60";
        renderAnalyticsAndCharts();
    }
}

// Add DT to specific section
function addDTToSection(e, secId) {
    e.preventDefault();
    const sec = state.sections.find(s => s.id === secId);
    if (!sec) return;

    const noLambung = document.getElementById(`dt-no-lambung-${secId}`).value.trim().toUpperCase();
    const operator = document.getElementById(`dt-operator-${secId}`).value.trim();
    let mitra = 'LMJ';

    if (sec.type === 'PIT - EFO') {
        mitra = document.getElementById(`dt-mitra-${secId}`).value;
    } else if (sec.barge) {
        mitra = sec.barge.contractor || 'LMJ';
    }

    if (!noLambung || !operator) return;

    const exists = sec.dtList.find(dt => dt.noLambung === noLambung);
    if (exists) {
        exists.operator = operator;
        exists.mitra = mitra;
    } else {
        sec.dtList.push({
            id: 'dt-' + Date.now() + '-' + Math.floor(Math.random() * 100),
            noLambung,
            operator,
            mitra,
            rits: [],
            capacityPerRit: 20
        });
    }

    document.getElementById(`dt-no-lambung-${secId}`).value = '';
    document.getElementById(`dt-operator-${secId}`).value = '';

    saveState();
    renderAll();
}

// Tap/Increment DT Ritase with exact current timestamp
function triggerRitaseTap(secId, dtId, isAdd) {
    const sec = state.sections.find(s => s.id === secId);
    if (!sec) return;
    const dt = sec.dtList.find(item => item.id === dtId);
    if (!dt) return;

    if (isAdd) {
        const now = new Date();
        const timeStr = now.toTimeString().split(' ')[0]; // HH:MM:SS
        dt.rits.push(timeStr);
    } else {
        if (dt.rits.length > 0) {
            dt.rits.pop();
        }
    }

    saveState();
    renderAll();

    if (selectedDtIdForDetail === dtId && selectedSectionIdForDetail === secId) {
        showRitDetail(secId, dtId);
    }
}

function removeDTFromSection(secId, dtId, noLambung) {
    showConfirm('Hapus Dump Truck', `Apakah Anda yakin ingin menghapus DT "${noLambung}" dari seksi ini? Seluruh log ritasenya akan hilang.`, () => {
        const sec = state.sections.find(s => s.id === secId);
        if (sec) {
            sec.dtList = sec.dtList.filter(d => d.id !== dtId);
            saveState();
            renderAll();
            showAlert('DT Dihapus', `Data unit "${noLambung}" berhasil dibersihkan.`);
        }
    });
}

function editDTDetails(secId, dtId) {
    const sec = state.sections.find(s => s.id === secId);
    if (!sec) return;
    const dt = sec.dtList.find(d => d.id === dtId);
    if (!dt) return;

    const newLambung = prompt("Edit No Lambung DT:", dt.noLambung);
    if (newLambung === null) return;
    const newOperator = prompt("Edit Nama Operator:", dt.operator);
    if (newOperator === null) return;

    dt.noLambung = newLambung.toUpperCase();
    dt.operator = newOperator;

    saveState();
    renderAll();
}

// Clear All/Hapus database transaksi hari ini
function triggerNewDayReset() {
    showConfirm('Mulai Shift Baru', 'Peringatan! Lakukan "Shift Baru" untuk mengarsipkan rekap harian saat ini dan memulai form baru yang bersih?', () => {
        let totalRits = 0;
        let totalTons = 0;
        let closedBargeNames = [];

        state.sections.forEach(sec => {
            const secRits = sec.dtList.reduce((sum, d) => sum + d.rits.length, 0);
            totalRits += secRits;
            totalTons += (secRits * 20); 
            if (sec.barge && sec.barge.name) {
                closedBargeNames.push(sec.barge.name);
            }
        });

        const archiveEntry = {
            date: state.global.date,
            shift: state.global.shift,
            unitCount: state.sections.reduce((sum, s) => sum + s.dtList.length, 0),
            totalRits,
            totalTons,
            bargeClosed: closedBargeNames.join(' / ') || '-'
        };

        state.archives.unshift(archiveEntry);

        // Reset dynamic sections DT lists
        state.sections.forEach(sec => {
            sec.dtList = [];
            if (sec.barge) {
                sec.barge.commence = '';
                sec.barge.castoff = '';
            }
        });

        if (state.global.shift === '1') {
            state.global.shift = '2';
        } else {
            state.global.shift = '1';
            const nextDate = new Date(state.global.date);
            nextDate.setDate(nextDate.getDate() + 1);
            state.global.date = nextDate.toISOString().split('T')[0];
        }

        saveState();
        loadState();
        renderAll();
        showAlert('Shift Diarsipkan', 'Shift berhasil diarsipkan! Memulai form baru.');
    });
}

// Render All Dynamic Sections (TAMPILAN 1)
function renderDynamicSections() {
    const container = document.getElementById('dynamic-sections-container');
    container.innerHTML = '';

    if (state.sections.length === 0) {
        container.innerHTML = `
            <div class="text-center p-12 bg-blue-950/40 border border-blue-800 rounded-3xl">
                <i class="fa-solid fa-folder-open text-5xl text-blue-500/50 mb-3"></i>
                <p class="text-blue-300 font-semibold">Belum ada seksi operasional.</p>
                <p class="text-xs text-slate-400 mt-1 mb-4">Silakan tambah seksi operasional baru menggunakan tombol di atas.</p>
            </div>
        `;
        return;
    }

    state.sections.forEach(sec => {
        let bargeHeaderHTML = '';
        let addDTFormHTML = '';

        // If section type involves Barge
        if (sec.barge) {
            const totalSecTons = sec.dtList.reduce((sum, d) => sum + (d.rits.length * d.capacityPerRit), 0);
            const progressPercent = Math.min(100, ((totalSecTons / (sec.barge.capacity || 7500)) * 100)).toFixed(1);

            bargeHeaderHTML = `
                <!-- Form Parameter Barge -->
                <div class="bg-blue-900/20 border border-blue-800/50 rounded-2xl p-4.5 grid grid-cols-2 md:grid-cols-5 gap-3.5 no-print">
                    <div>
                        <label class="block text-[10px] font-bold text-blue-300 uppercase mb-1">Nama Barge</label>
                        <input type="text" value="${sec.barge.name || ''}" placeholder="BG. Makmur"
                               onchange="updateDynamicBargeParam('${sec.id}', 'name', this)"
                               class="w-full bg-blue-950 border border-blue-800 rounded-lg p-2 text-xs text-white font-bold uppercase outline-none focus:border-cyan-500">
                    </div>
                    <div>
                        <label class="block text-[10px] font-bold text-blue-300 uppercase mb-1">Mitra Barging</label>
                        <select onchange="updateDynamicBargeParam('${sec.id}', 'contractor', this)"
                                class="w-full bg-blue-950 border border-blue-800 rounded-lg p-2 text-xs text-white font-bold outline-none focus:border-cyan-500">
                            <option value="LMJ" ${sec.barge.contractor === 'LMJ' ? 'selected' : ''}>LMJ</option>
                            <option value="EAP" ${sec.barge.contractor === 'EAP' ? 'selected' : ''}>EAP</option>
                        </select>
                    </div>
                    <div class="grid grid-cols-2 gap-1">
                        <div>
                            <label class="block text-[9px] font-bold text-blue-300 uppercase mb-1">Commence</label>
                            <input type="time" value="${sec.barge.commence || ''}"
                                   onchange="updateDynamicBargeParam('${sec.id}', 'commence', this)"
                                   class="w-full bg-blue-950 border border-blue-800 rounded-lg p-2 text-xs text-white outline-none">
                        </div>
                        <div>
                            <label class="block text-[9px] font-bold text-blue-300 uppercase mb-1">Cast Off</label>
                            <input type="time" value="${sec.barge.castoff || ''}"
                                   onchange="updateDynamicBargeParam('${sec.id}', 'castoff', this)"
                                   class="w-full bg-blue-950 border border-blue-800 rounded-lg p-2 text-xs text-white outline-none">
                        </div>
                    </div>
                    <div>
                        <label class="block text-[10px] font-bold text-blue-300 uppercase mb-1">Kapasitas (Ton)</label>
                        <input type="number" value="${sec.barge.capacity || 7500}" placeholder="Kapasitas"
                               onchange="updateDynamicBargeParam('${sec.id}', 'capacity', this)"
                               class="w-full bg-blue-950 border border-blue-800 rounded-lg p-2 text-xs text-white font-bold outline-none focus:border-cyan-500">
                    </div>
                    <div class="col-span-2 md:col-span-1 flex flex-col justify-end">
                        <div class="bg-blue-950 border border-blue-800/80 p-2 rounded-lg text-center">
                            <p class="text-[9px] text-blue-300 uppercase font-semibold">Progress</p>
                            <p class="text-sm font-black text-white mt-0.5">${totalSecTons} / ${sec.barge.capacity} T (${progressPercent}%)</p>
                        </div>
                    </div>
                </div>

                <!-- Progress Loading Bar Visual -->
                <div class="h-2 rounded-full bg-blue-950 overflow-hidden mt-2 no-print">
                    <div class="h-full bg-gradient-to-r from-blue-600 to-cyan-400 transition-all duration-300" style="width: ${progressPercent}%;"></div>
                </div>
            `;

            addDTFormHTML = `
                <!-- Form Tambah DT (Barge) -->
                <div class="bg-blue-950/40 border border-blue-800/40 rounded-2xl p-4.5 no-print">
                    <h4 class="text-xs font-bold text-cyan-300 uppercase tracking-wider mb-3"><i class="fa-solid fa-plus mr-1"></i> Tambah Dump Truck (Ke Barge)</h4>
                    <form onsubmit="addDTToSection(event, '${sec.id}')" class="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <input type="text" id="dt-no-lambung-${sec.id}" required placeholder="No Lambung DT (Contoh: DT-001)"
                               class="bg-blue-950 border border-blue-800 rounded-xl p-3 text-sm text-white font-extrabold uppercase placeholder-blue-700/80 outline-none focus:border-cyan-500">
                        <input type="text" id="dt-operator-${sec.id}" required placeholder="Nama Operator"
                               class="bg-blue-950 border border-blue-800 rounded-xl p-3 text-sm text-white capitalize placeholder-blue-700/80 outline-none focus:border-cyan-500">
                        <button type="submit" class="bg-blue-600 hover:bg-blue-700 text-white font-extrabold p-3 rounded-xl shadow-lg transition duration-200">
                            Catat Data DT
                        </button>
                    </form>
                </div>
            `;
        } else {
            // For Stockpile PIT-EFO (No barge fields)
            bargeHeaderHTML = `
                <div class="bg-amber-500/10 border border-amber-500/20 text-amber-400 p-4 rounded-2xl text-xs flex justify-between items-center no-print">
                    <span class="font-bold"><i class="fa-solid fa-warehouse mr-1.5"></i> SEKSI STOCKPILE - PENGIRIMAN UNTUK AREA GUDANG ORE</span>
                    <span class="font-mono">Rute Stockpile Harian</span>
                </div>
            `;

            addDTFormHTML = `
                <!-- Form Tambah DT (Stockpile) -->
                <div class="bg-blue-950/40 border border-blue-800/40 rounded-2xl p-4.5 no-print">
                    <h4 class="text-xs font-bold text-amber-400 uppercase tracking-wider mb-3"><i class="fa-solid fa-plus mr-1"></i> Tambah Dump Truck (Ke Stockpile)</h4>
                    <form onsubmit="addDTToSection(event, '${sec.id}')" class="grid grid-cols-1 md:grid-cols-4 gap-3">
                        <input type="text" id="dt-no-lambung-${sec.id}" required placeholder="No Lambung DT (Contoh: DT-002)"
                               class="bg-blue-950 border border-blue-800 rounded-xl p-3 text-sm text-white font-extrabold uppercase placeholder-blue-700/80 outline-none focus:border-cyan-500">
                        <input type="text" id="dt-operator-${sec.id}" required placeholder="Nama Operator"
                               class="bg-blue-950 border border-blue-800 rounded-xl p-3 text-sm text-white capitalize placeholder-blue-700/80 outline-none focus:border-cyan-500">
                        <select id="dt-mitra-${sec.id}" class="bg-blue-950 border border-blue-800 rounded-xl p-3 text-sm text-white font-bold outline-none focus:border-cyan-500">
                            <option value="LMJ">Mitra: LMJ</option>
                            <option value="EAP">Mitra: EAP</option>
                        </select>
                        <button type="submit" class="bg-blue-600 hover:bg-blue-700 text-white font-extrabold p-3 rounded-xl shadow-lg transition duration-200">
                            Catat Data DT
                        </button>
                    </form>
                </div>
            `;
        }

        // Table rows generation
        let rowsHTML = '';
        if (sec.dtList.length === 0) {
            rowsHTML = `<tr><td colspan="6" class="p-5 text-center text-blue-300 bg-blue-950/20">Belum ada unit DT terdaftar pada seksi ini.</td></tr>`;
        } else {
            sec.dtList.forEach(dt => {
                const ritCount = dt.rits.length;
                const totalTons = ritCount * dt.capacityPerRit;
                const lastTime = ritCount > 0 ? dt.rits[ritCount - 1] : '-';

                rowsHTML += `
                    <tr class="hover:bg-blue-900/20 transition text-slate-100 font-semibold border-b border-blue-900/30">
                        <td class="p-3.5 font-bold text-sm tracking-wide text-white flex items-center gap-2">
                            <span class="text-cyan-400"><i class="fa-solid fa-truck"></i></span>
                            ${dt.noLambung}
                            <span class="text-[9px] px-1.5 py-0.5 bg-blue-900 border border-blue-700 text-blue-300 rounded font-bold uppercase">${dt.mitra}</span>
                        </td>
                        <td class="p-3.5 text-slate-300 capitalize text-xs">${dt.operator}</td>
                        <td class="p-3.5 text-center">
                            <div class="inline-flex items-center gap-1.5">
                                <button onclick="triggerRitaseTap('${sec.id}', '${dt.id}', false)" class="w-8 h-8 rounded-lg bg-red-500/10 hover:bg-red-500 hover:text-white text-red-400 font-extrabold flex items-center justify-center transition border border-red-500/20 shadow-md">
                                    <i class="fa-solid fa-minus text-xs"></i>
                                </button>
                                
                                <!-- CLICKABLE ROMAN BUTTON -->
                                <button onclick="showRitDetail('${sec.id}', '${dt.id}')" 
                                        class="px-4 min-w-[5.5rem] py-1 bg-cyan-950 hover:bg-cyan-900/80 border border-cyan-800/40 rounded-xl transition duration-150 flex flex-col items-center group cursor-pointer"
                                        title="Klik untuk detail jam hauling">
                                    <p class="font-black text-sm text-cyan-400 font-mono tracking-tight group-hover:scale-105 transition-transform">${toRoman(ritCount)}</p>
                                    <p class="text-[9px] text-slate-400">(${ritCount} Rit) <i class="fa-solid fa-eye text-[8px] text-cyan-500/80 ml-0.5"></i></p>
                                </button>

                                <button onclick="triggerRitaseTap('${sec.id}', '${dt.id}', true)" class="w-8 h-8 rounded-lg bg-emerald-500/10 hover:bg-emerald-500 hover:text-white text-emerald-400 font-extrabold flex items-center justify-center transition border border-emerald-500/20 shadow-md">
                                    <i class="fa-solid fa-plus text-xs"></i>
                                </button>
                            </div>
                        </td>
                        <td class="p-3.5 text-right font-mono text-xs font-bold text-slate-300">${lastTime}</td>
                        <td class="p-3.5 text-right font-black text-sm text-white">${totalTons} <span class="text-[10px] text-blue-300 font-normal">Ton</span></td>
                        <td class="p-3.5 text-center no-print">
                            <div class="inline-flex gap-1.5">
                                <button onclick="editDTDetails('${sec.id}', '${dt.id}')" class="p-1.5 bg-blue-900/50 hover:bg-blue-800 text-cyan-400 rounded-lg transition" title="Edit DT">
                                    <i class="fa-solid fa-edit text-xs"></i>
                                </button>
                                <button onclick="removeDTFromSection('${sec.id}', '${dt.id}', '${dt.noLambung}')" class="p-1.5 bg-red-950/40 hover:bg-red-900 text-red-400 rounded-lg transition" title="Hapus">
                                    <i class="fa-solid fa-trash text-xs"></i>
                                </button>
                            </div>
                        </td>
                    </tr>
                `;
            });
        }

        container.innerHTML += `
            <!-- DYNAMIC ACCORDION BOX -->
            <div class="bg-blue-950/80 border border-blue-800 rounded-3xl overflow-hidden shadow-2xl">
                <div class="bg-gradient-to-r from-blue-700 to-blue-900 p-5 flex items-center justify-between cursor-pointer" onclick="toggleSectionAccordion('body-${sec.id}')">
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 rounded-xl bg-blue-600/40 text-cyan-300 flex items-center justify-center">
                            <i class="${sec.type === 'PIT - EFO' ? 'fa-solid fa-warehouse' : 'fa-solid fa-ship'}"></i>
                        </div>
                        <div>
                            <h3 class="text-base font-extrabold text-white">${sec.title}</h3>
                            <p class="text-xs text-blue-200">Jenis: Rute ${sec.type}</p>
                        </div>
                    </div>
                    <div class="flex items-center gap-4 no-print">
                        <button onclick="event.stopPropagation(); removeSection('${sec.id}', '${sec.title}')" class="p-1.5 bg-red-500/10 hover:bg-red-500 border border-red-500/30 rounded-lg text-red-400 hover:text-white transition" title="Hapus Seksi Kerja">
                            <i class="fa-solid fa-trash text-xs"></i> Hapus Seksi
                        </button>
                        <span id="icon-body-${sec.id}" class="text-xl text-white transition-transform duration-200"><i class="fa-solid fa-chevron-down"></i></span>
                    </div>
                </div>

                <div id="body-${sec.id}" class="p-6 space-y-6 transition-all duration-300">
                    ${bargeHeaderHTML}
                    ${addDTFormHTML}

                    <!-- Table of DT -->
                    <div class="border border-blue-800/80 rounded-2xl overflow-hidden">
                        <table class="w-full text-left text-xs whitespace-nowrap">
                            <thead class="bg-blue-900/60 text-blue-200 uppercase tracking-wider">
                                <tr>
                                    <th class="p-3">No Lambung</th>
                                    <th class="p-3">Operator</th>
                                    <th class="p-3 text-center w-40">Ritase (Romawi/Numerik)</th>
                                    <th class="p-3 text-right">Waktu Terakhir</th>
                                    <th class="p-3 text-right">Total Tonase</th>
                                    <th class="p-3 text-center no-print">Aksi</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-blue-900/50">
                                ${rowsHTML}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        `;
    });
}

// SHOW DETAILED LOGS MODAL & TIME EDITING
function showRitDetail(secId, dtId) {
    const sec = state.sections.find(s => s.id === secId);
    if (!sec) return;
    const dt = sec.dtList.find(item => item.id === dtId);
    if (!dt) return;

    selectedDtIdForDetail = dtId;
    selectedSectionIdForDetail = secId;

    document.getElementById('rit-modal-lambung').innerText = dt.noLambung;
    document.getElementById('rit-modal-operator').innerText = `${dt.operator} (${dt.mitra})`;
    document.getElementById('rit-modal-subtitle').innerText = `Seksi: ${sec.title}`;

    const listEl = document.getElementById('rit-modal-list');
    listEl.innerHTML = '';

    if (dt.rits.length === 0) {
        listEl.innerHTML = `<div class="p-4 text-center text-xs text-blue-300/60 bg-blue-900/10 border border-blue-800/20 rounded-xl">Belum ada hauling yang tercatat untuk unit ini hari ini.</div>`;
    } else {
        dt.rits.forEach((timeStr, idx) => {
            listEl.innerHTML += `
                <div class="flex items-center justify-between p-2.5 bg-blue-950/40 border border-blue-900/60 rounded-xl text-xs text-slate-200">
                    <div class="flex items-center gap-2">
                        <span class="font-extrabold text-cyan-400 w-12 text-right">Rit ${toRoman(idx + 1)} :</span>
                        <span class="font-mono bg-blue-900/50 px-2 py-0.5 rounded font-bold">${timeStr}</span>
                    </div>
                    <div class="flex items-center gap-1.5">
                        <button onclick="editTimestampValue('${secId}', '${dtId}', ${idx})" class="p-1 text-cyan-400 hover:text-cyan-300 hover:bg-blue-900/60 rounded transition" title="Koreksi Jam">
                            <i class="fa-solid fa-edit text-[10px]"></i>
                        </button>
                        <button onclick="deleteTimestampAtIndex('${secId}', '${dtId}', ${idx})" class="p-1 text-red-400 hover:text-red-500 hover:bg-blue-900/60 rounded transition" title="Hapus Rit Ini">
                            <i class="fa-solid fa-trash-can text-[10px]"></i>
                        </button>
                    </div>
                </div>
            `;
        });
    }

    document.getElementById('rit-detail-modal').classList.remove('hidden');
    document.getElementById('rit-detail-modal').classList.add('flex');
}

function closeRitModal() {
    selectedDtIdForDetail = null;
    selectedSectionIdForDetail = null;
    document.getElementById('rit-detail-modal').classList.add('hidden');
    document.getElementById('rit-detail-modal').classList.remove('flex');
}

// Edit single timestamp within a DT trip list
function editTimestampValue(secId, dtId, idx) {
    const sec = state.sections.find(s => s.id === secId);
    if (!sec) return;
    const dt = sec.dtList.find(item => item.id === dtId);
    if (!dt) return;

    const originalTime = dt.rits[idx];
    const newTime = prompt(`Edit waktu untuk Rit ${toRoman(idx + 1)} (Format HH:MM:SS):`, originalTime);
    
    if (newTime !== null && newTime.trim() !== "") {
        dt.rits[idx] = newTime.trim();
        saveState();
        renderAll();
        showRitDetail(secId, dtId); 
    }
}

// Delete single timestamp within a DT trip list
function deleteTimestampAtIndex(secId, dtId, idx) {
    const sec = state.sections.find(s => s.id === secId);
    if (!sec) return;
    const dt = sec.dtList.find(item => item.id === dtId);
    if (!dt) return;

    showConfirm('Hapus Ritase', `Apakah Anda yakin ingin menghapus catatan Rit ${toRoman(idx + 1)} (${dt.rits[idx]})?`, () => {
        dt.rits.splice(idx, 1);
        saveState();
        renderAll();
        showRitDetail(secId, dtId); 
        showAlert('Ritase Dihapus', 'Trip tercatat berhasil dihapus.');
    });
}

// TAMPILAN 2: Render Logs & Archives
function renderArchiveAndHistory() {
    const query = document.getElementById('search-query').value.trim().toLowerCase();
    const tbodyLog = document.getElementById('full-history-log');
    tbodyLog.innerHTML = '';

    const explodedLogs = [];
    state.sections.forEach(sec => {
        sec.dtList.forEach(dt => {
            dt.rits.forEach((time, index) => {
                explodedLogs.push({
                    time,
                    rute: sec.title,
                    noLambung: dt.noLambung,
                    operator: dt.operator,
                    mitra: dt.mitra,
                    ritNumber: index + 1,
                    tonnage: dt.capacityPerRit,
                    bargeName: sec.barge ? sec.barge.name : '-'
                });
            });
        });
    });

    const filteredLogs = explodedLogs.filter(log => 
        log.noLambung.toLowerCase().includes(query) || 
        log.operator.toLowerCase().includes(query)
    );

    filteredLogs.sort((a,b) => b.time.localeCompare(a.time));

    if (filteredLogs.length === 0) {
        tbodyLog.innerHTML = `<tr><td colspan="8" class="p-6 text-center text-blue-300">Belum ada log ketukan pen checker hari ini.</td></tr>`;
    } else {
        filteredLogs.forEach(log => {
            tbodyLog.innerHTML += `
                <tr class="hover:bg-blue-900/20 text-xs border-b border-blue-900/30">
                    <td class="p-3 font-mono font-bold text-cyan-400">${log.time}</td>
                    <td class="p-3 font-bold">${log.rute}</td>
                    <td class="p-3 font-extrabold text-white text-sm">${log.noLambung}</td>
                    <td class="p-3 capitalize">${log.operator}</td>
                    <td class="p-3"><span class="px-2 py-0.5 bg-blue-900 border border-blue-700 text-slate-300 font-bold rounded">${log.mitra}</span></td>
                    <td class="p-3 text-slate-400">${log.bargeName || '-'}</td>
                    <td class="p-3 text-right font-black text-cyan-300">${toRoman(log.ritNumber)} (${log.ritNumber})</td>
                    <td class="p-3 text-right font-black text-white">${log.tonnage} T</td>
                </tr>
            `;
        });
    }

    const tbodyArch = document.getElementById('archive-table-body');
    tbodyArch.innerHTML = '';
    if (state.archives.length === 0) {
        tbodyArch.innerHTML = `<tr><td colspan="5" class="p-4 text-center text-blue-300">Arsip database kosong.</td></tr>`;
    } else {
        state.archives.forEach(arch => {
            tbodyArch.innerHTML += `
                <tr class="hover:bg-blue-900/20 border-b border-blue-900/30">
                    <td class="p-3 font-bold text-slate-300">${arch.date} <span class="text-cyan-400 ml-1">S${arch.shift}</span></td>
                    <td class="p-3 text-center font-bold">${arch.unitCount} DT</td>
                    <td class="p-3 text-center font-mono font-bold text-amber-400">${toRoman(arch.totalRits)} (${arch.totalRits})</td>
                    <td class="p-3 text-center font-black text-white">${arch.totalTons} Ton</td>
                    <td class="p-3 text-xs text-slate-400">${arch.bargeClosed}</td>
                </tr>
            `;
        });
    }
}

// TAMPILAN 3: Analytics Row & Chart rendering
function renderAnalyticsAndCharts() {
    let todayRits = 0;
    let todayTons = 0;

    state.sections.forEach(sec => {
        const secRits = sec.dtList.reduce((sum, d) => sum + d.rits.length, 0);
        todayRits += secRits;
        todayTons += (secRits * 20); 
    });

    const anaTodayRit = document.getElementById('ana-today-rit');
    const anaTodayRitRom = document.getElementById('ana-today-rit-rom');
    const anaTodayTon = document.getElementById('ana-today-ton');
    const anaTodayTonRom = document.getElementById('ana-today-ton-rom');
    const anaClosedBarges = document.getElementById('ana-closed-barges');

    if (anaTodayRit) anaTodayRit.innerText = todayRits;
    if (anaTodayRitRom) anaTodayRitRom.innerText = `Romawi: ${toRoman(todayRits)}`;

    if (anaTodayTon) anaTodayTon.innerText = `${todayTons} Ton`;
    if (anaTodayTonRom) anaTodayTonRom.innerText = `Romawi: ${toRoman(todayTons)}`;

    const closedCount = state.archives.length;
    if (anaClosedBarges) anaClosedBarges.innerText = closedCount;

    // CYCLE TIME MATH (Successive tapping delays)
    const dtCycles = {};
    state.sections.forEach(sec => {
        sec.dtList.forEach(dt => {
            if (dt.rits.length >= 2) {
                const key = `${sec.title} - ${dt.noLambung}`;
                if (!dtCycles[key]) dtCycles[key] = [];
                
                const totalMins = dt.rits.map(timeStr => {
                    const [h, m, s] = timeStr.split(':').map(Number);
                    return h * 60 + m + (s / 60);
                });
                totalMins.sort((a,b) => a-b);
                
                let diffs = [];
                for(let i=1; i<totalMins.length; i++) {
                    diffs.push(totalMins[i] - totalMins[i-1]);
                }
                const avg = diffs.reduce((sum, x) => sum + x, 0) / diffs.length;
                dtCycles[key] = avg;
            }
        });
    });

    const cycleArray = Object.entries(dtCycles).map(([unit, avg]) => ({ unit, avg }));
    const fastestUnit = document.getElementById('cycle-fastest-unit');
    const fastestTime = document.getElementById('cycle-fastest-time');
    const slowestUnit = document.getElementById('cycle-slowest-unit');
    const slowestTime = document.getElementById('cycle-slowest-time');
    const avgCycle = document.getElementById('ana-avg-cycle');
    const cycleRange = document.getElementById('ana-cycle-range');

    if (cycleArray.length > 0) {
        cycleArray.sort((a,b) => a.avg - b.avg);
        const fastest = cycleArray[0];
        const slowest = cycleArray[cycleArray.length - 1];

        if (fastestUnit) fastestUnit.innerText = fastest.unit;
        if (fastestTime) fastestTime.innerText = `${Math.round(fastest.avg)} Menit`;

        if (slowestUnit) slowestUnit.innerText = slowest.unit;
        if (slowestTime) slowestTime.innerText = `${Math.round(slowest.avg)} Menit`;

        const sumAvg = cycleArray.reduce((sum, x) => sum + x.avg, 0);
        const overalMins = Math.round(sumAvg / cycleArray.length);
        if (avgCycle) avgCycle.innerHTML = `${overalMins} <span class="text-xs font-normal text-slate-400 font-sans">Mnt</span>`;
        if (cycleRange) cycleRange.innerText = `Rentang: ${Math.round(fastest.avg)}m s/d ${Math.round(slowest.avg)}m`;
    } else {
        if (fastestUnit) fastestUnit.innerText = '-';
        if (fastestTime) fastestTime.innerText = '-';
        if (slowestUnit) slowestUnit.innerText = '-';
        if (slowestTime) slowestTime.innerText = '-';
        if (avgCycle) avgCycle.innerHTML = `0 <span class="text-xs font-normal text-slate-400 font-sans">Mnt</span>`;
        if (cycleRange) cycleRange.innerText = `Butuh min 2 ritase per unit`;
    }

    // Charts Rendering via ChartJS
    const labelsMap = ['PIT - BARGE', 'PIT - EFO', 'EFO - BARGE'];

    const lmjData = labelsMap.map(rute => {
        let rits = 0;
        state.sections.forEach(sec => {
            sec.dtList.forEach(dt => {
                if (dt.mitra === 'LMJ' && sec.type === rute) {
                    rits += dt.rits.length;
                }
            });
        });
        return rits;
    });

    const eapData = labelsMap.map(rute => {
        let rits = 0;
        state.sections.forEach(sec => {
            sec.dtList.forEach(dt => {
                if (dt.mitra === 'EAP' && sec.type === rute) {
                    rits += dt.rits.length;
                }
            });
        });
        return rits;
    });

    if (mitraChartInstance) {
        mitraChartInstance.destroy();
    }

    const ctx1 = document.getElementById('mitraChart');
    if (ctx1) {
        mitraChartInstance = new Chart(ctx1.getContext('2d'), {
            type: 'bar',
            data: {
                labels: labelsMap,
                datasets: [
                    {
                        label: 'LMJ',
                        data: lmjData,
                        backgroundColor: 'rgba(59, 130, 246, 0.85)',
                        borderColor: '#3b82f6',
                        borderWidth: 1.5,
                        borderRadius: 6
                    },
                    {
                        label: 'EAP',
                        data: eapData,
                        backgroundColor: 'rgba(6, 182, 212, 0.85)',
                        borderColor: '#06b6d4',
                        borderWidth: 1.5,
                        borderRadius: 6
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { labels: { color: '#94a3b8', font: { family: 'Plus Jakarta Sans', weight: 'bold' } } }
                },
                scales: {
                    x: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#94a3b8' } },
                    y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#94a3b8' } }
                }
            }
        });
    }

    // Doughnut chart route distribution
    let countPB = 0;
    let countPE = 0;
    let countEB = 0;

    state.sections.forEach(sec => {
        const totalSecRits = sec.dtList.reduce((sum, d) => sum + d.rits.length, 0);
        if (sec.type === 'PIT - BARGE') countPB += totalSecRits;
        if (sec.type === 'PIT - EFO') countPE += totalSecRits;
        if (sec.type === 'EFO - BARGE') countEB += totalSecRits;
    });

    if (routePieChartInstance) {
        routePieChartInstance.destroy();
    }

    const ctx2 = document.getElementById('routePieChart');
    if (ctx2) {
        routePieChartInstance = new Chart(ctx2.getContext('2d'), {
            type: 'doughnut',
            data: {
                labels: labelsMap,
                datasets: [{
                    data: [countPB, countPE, countEB],
                    backgroundColor: [
                        'rgba(16, 185, 129, 0.85)',
                        'rgba(245, 158, 11, 0.85)',
                        'rgba(168, 85, 247, 0.85)'
                    ],
                    borderColor: '#0b1528',
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                cutout: '70%'
            }
        });
    }

    // Update Legend DOM
    const total = countPB + countPE + countEB || 1;
    const legendEl = document.getElementById('pie-chart-legend');
    if (legendEl) {
        legendEl.innerHTML = `
            <div class="flex items-center justify-between text-xs font-bold">
                <span class="flex items-center gap-1.5"><span class="w-3 h-3 bg-emerald-500 rounded-full inline-block"></span> PIT - BARGE</span>
                <span class="text-white">${countPB} Rit (${Math.round((countPB/total)*100)}%)</span>
            </div>
            <div class="flex items-center justify-between text-xs font-bold">
                <span class="flex items-center gap-1.5"><span class="w-3 h-3 bg-amber-500 rounded-full inline-block"></span> PIT - EFO</span>
                <span class="text-white">${countPE} Rit (${Math.round((countPE/total)*100)}%)</span>
            </div>
            <div class="flex items-center justify-between text-xs font-bold">
                <span class="flex items-center gap-1.5"><span class="w-3 h-3 bg-purple-500 rounded-full inline-block"></span> EFO - BARGE</span>
                <span class="text-white">${countEB} Rit (${Math.round((countEB/total)*100)}%)</span>
            </div>
        `;
    }
}

// Export data to CSV terformat MS Excel
function exportToExcel() {
    let csv = "\ufeff"; // BOM for Excel UTF-8 support
    csv += "LAPORAN CHEKER HAULING DAN BARGING DYNAMIC\n";
    csv += `Ekstrak Tanggal:,${new Date().toLocaleString()}\n`;
    csv += `Tanggal Shift Terpilih:,${state.global.date}\n`;
    csv += `Shift:,Shift ${state.global.shift}\n`;
    csv += `Target Jam Kerja:,${state.global.startTime} s/d ${state.global.endTime}\n\n`;

    csv += "DOKUMEN DETAIL KETUKAN TRANSAKSI\n";
    csv += "Waktu,Rute/Seksi,No Lambung,Operator,Mitra,Barge Terkait,Ritase Ke-,Tonase (Ton)\n";

    state.sections.forEach(sec => {
        sec.dtList.forEach(dt => {
            dt.rits.forEach((time, index) => {
                const bName = sec.barge ? sec.barge.name : '-';
                csv += `${time},${sec.title},${dt.noLambung},${dt.operator},${dt.mitra},${bName},${index + 1},${dt.capacityPerRit}\n`;
            });
        });
    });

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Laporan_Hauling_Dynamic_${state.global.date}_Shift${state.global.shift}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

function renderAll() {
    renderDynamicSections();
}

// 3. Eksplorasi Global Bindings agar elemen onclick/onsubmit HTML bisa memanggil fungsi di dalam Module
window.handleLogin = handleLogin;
window.logout = logout;
window.triggerNewDayReset = triggerNewDayReset;
window.switchTab = switchTab;
window.saveGlobalSettings = saveGlobalSettings;
window.openAddSectionModal = openAddSectionModal;
window.closeAddSectionModal = closeAddSectionModal;
window.addSectionSubmit = addSectionSubmit;
window.removeSection = removeSection;
window.updateDynamicBargeParam = updateDynamicBargeParam;
window.addDTToSection = addDTToSection;
window.triggerRitaseTap = triggerRitaseTap;
window.removeDTFromSection = removeDTFromSection;
window.editDTDetails = editDTDetails;
window.showRitDetail = showRitDetail;
window.closeRitModal = closeRitModal;
window.editTimestampValue = editTimestampValue;
window.deleteTimestampAtIndex = deleteTimestampAtIndex;
window.renderArchiveAndHistory = renderArchiveAndHistory;
window.exportToExcel = exportToExcel;
window.closeAlertModal = closeAlertModal;
window.toggleSectionAccordion = toggleSectionAccordion;
