// Principal Libs and Var
const express = require('express');
const http = require('http');
const https = require('https');
const { Server } = require('socket.io');
const { LiveChat } = require('youtube-chat');
const fs = require('fs');
const path = require('path');
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });
const BASE_DIR = process.pkg ? path.dirname(process.execPath) : __dirname;

app.use(express.static(path.join(BASE_DIR, 'public')));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

let liveChat = null;
const activeAvatars = new Map();
const CONFIG_FILE = path.join(BASE_DIR, 'avatars_config.json');
const GLOBAL_CONFIG_FILE = path.join(BASE_DIR, 'config.cfg');

// Configuration Global Default 
const DEFAULT_GLOBAL_CONFIG = {
    superChatOnly: false,
    jail: { x: 40, y: 40, scale: 2 },
    customAnimations: {
        sit: {
            row: 4,
            frames: 5,
            fps: 6,
            hatOffsetsY: [1, 0, 1, 0, 1],
            otherOffsetsY: [3, 2, 3, 2, 3],
            randomChance: 0.1
        },
        think: {
            row: 3,
            frames: 5,
            fps: 6,
            hatOffsetsY: [-1, 0, 1, 0, -1],
            otherOffsetsY: [0, 1, 2, 1, 0],
            randomChance: 0.12
        }
    },
    customCommands: {
        "!sit": { action: "sit", superChatOnly: false },
        "!think": { action: "think", superChatOnly: false }
    },
    customResources: {
        avatarSheet: "res/AvatarsEvo.png",
        cosmeticsSheet: "res/Cosmetics.png",
        jailSprite: "res/Jail.png",
        hatCount: 8,
        otherCount: 8
    }
};

// Load Configuration, if Exist
function loadConfig() {
    try {
        if (fs.existsSync(CONFIG_FILE)) {
            return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
        }
    } catch (err) {
        console.error("Error to Read Config:", err);
    }
    return {};
}

// Save configuration
function saveConfig(config) {
    try {
        fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf8');
    } catch (err) {
        console.error("Error to Save Data:", err);
    }
}

// Load Global Config
function loadGlobalConfig() {
    try {
        if (fs.existsSync(GLOBAL_CONFIG_FILE)) {
            const parsed = JSON.parse(fs.readFileSync(GLOBAL_CONFIG_FILE, 'utf8'));
            return {
                superChatOnly: Boolean(parsed.superChatOnly ?? DEFAULT_GLOBAL_CONFIG.superChatOnly),
                jail: { ...DEFAULT_GLOBAL_CONFIG.jail, ...(parsed.jail || {}) },
                customAnimations: parsed.customAnimations !== undefined ? parsed.customAnimations : DEFAULT_GLOBAL_CONFIG.customAnimations,
                customCommands: parsed.customCommands !== undefined ? parsed.customCommands : DEFAULT_GLOBAL_CONFIG.customCommands,
                customResources: { ...DEFAULT_GLOBAL_CONFIG.customResources, ...(parsed.customResources || {}) }
            };
        } else {
            saveGlobalConfig(DEFAULT_GLOBAL_CONFIG);
        }
    } catch (err) {
        console.error("Error to Read config.cfg:", err);
    }
    return JSON.parse(JSON.stringify(DEFAULT_GLOBAL_CONFIG));
}

// Save Global Config
function saveGlobalConfig(globalCfg) {
    try {
        fs.writeFileSync(GLOBAL_CONFIG_FILE, JSON.stringify(globalCfg, null, 2), 'utf8');
    } catch (err) {
        console.error("Error to Save config.cfg:", err);
    }
}

///=========================================================================///
///============================ AVATAR PROFILES ============================///
///=========================================================================///

// Get the User Profiles //
function getUserProfile(config, username) {
    const raw = config[username] || {};
    return {
        hat: Number.isInteger(raw.hat) ? raw.hat : -1,
        other: Number.isInteger(raw.other) ? raw.other : -1,
        banned: raw.banned === 1 ? 1 : 0
    };
}

// Create Avatar Entity
function buildAvatarObject(username, profile, x = null) {
    return {
        id: username,
        name: username,
        x: x !== null ? x : Math.random() * 700 + 50,
        state: 'idle',
        banned: profile.banned,
        cosmetics: {
            hat: profile.hat,
            other: profile.other
        }
    };
}

// Init Chat Reader
function startChatListener(liveId) {
    if (liveChat) {
        liveChat.stop();
    }

    liveChat = new LiveChat({ liveId: liveId });

    liveChat.on("chat", (chatItem) => {
        const username = chatItem.author?.name;
        const message = (chatItem.message?.[0]?.text || "").trim();
        if (!username || !message) return;

        const isSuperChat = Boolean(chatItem.isSuperChat || chatItem.superchat || chatItem.type === 'superChat');
        console.log(`[Chat] ${username}: ${message} ${isSuperChat ? '[SUPER CHAT]' : ''}`);

        const cmd = message.toLowerCase();
        const config = loadConfig();
        const globalConfig = loadGlobalConfig();

        if (cmd === "!join") {
            if (globalConfig.superChatOnly && !isSuperChat) {
                console.log(`[Restriction] ${username} Super Chat required to join.`);
                return;
            }
            if (!activeAvatars.has(username)) {
                const profile = getUserProfile(config, username);
                const newAvatar = buildAvatarObject(username, profile);
                activeAvatars.set(username, newAvatar);
                io.emit('avatarJoined', newAvatar);
            }
            return;
        }

        const currentAvatar = activeAvatars.get(username);
        if (!currentAvatar) return;

        const profile = getUserProfile(config, username);
        if (currentAvatar.banned === 1 || profile.banned === 1) {
            console.log(`[Blocked] ${username} He is banned; he cannot execute animations.`);
            return;
        }

        if (cmd === "!jump") {
            io.emit('avatarAction', { id: username, action: 'jump' });
        } else if (globalConfig.customCommands && globalConfig.customCommands[cmd]) {
            const customCmd = globalConfig.customCommands[cmd];
            if (customCmd.superChatOnly && !isSuperChat) {
                console.log(`[Restricción] Comando ${cmd} de ${username} Super Chat required.`);
                return;
            }
            io.emit('avatarAction', { id: username, action: customCmd.action });
        }
    });

    liveChat.start()
        .then(() => console.log(`[YouTube] Connected to the stream: ${liveId}`))
        .catch((err) => console.error("[YouTube Error]:", err));
}

app.get('/api/avatars', (req, res) => {
    const config = loadConfig();
    const normalizedConfig = {};
    for (const key of Object.keys(config)) {
        normalizedConfig[key] = getUserProfile(config, key);
    }

    res.json({
        active: Array.from(activeAvatars.values()),
        config: normalizedConfig,
        globalConfig: loadGlobalConfig()
    });
});

// Apply User Refresh Data
function applyUserUpdate(username, hat, other, banned) {
    const config = loadConfig();
    const current = getUserProfile(config, username);

    const updatedProfile = {
        hat: hat !== undefined ? parseInt(hat, 10) : current.hat,
        other: other !== undefined ? parseInt(other, 10) : current.other,
        banned: banned !== undefined ? (parseInt(banned, 10) === 1 ? 1 : 0) : current.banned
    };

    config[username] = updatedProfile;
    saveConfig(config);

    if (activeAvatars.has(username)) {
        const av = activeAvatars.get(username);
        av.cosmetics = { hat: updatedProfile.hat, other: updatedProfile.other };
        av.banned = updatedProfile.banned;
        io.emit('updateUserState', {
            id: username,
            cosmetics: av.cosmetics,
            banned: av.banned
        });
    }

    return updatedProfile;
}

// Update User
app.post('/api/update-user', (req, res) => {
    const { username, hat, other, banned } = req.body;
    if (!username) {
        return res.status(400).json({ success: false, message: 'Username missing' });
    }
    const updated = applyUserUpdate(username, hat, other, banned);
    res.json({ success: true, message: `Usuario ${username} update`, profile: updated });
});

// Update Global Config
app.post('/api/update-global-config', (req, res) => {
    try {
        const incoming = req.body || {};
        const current = loadGlobalConfig();
        const merged = {
            superChatOnly: incoming.superChatOnly !== undefined ? Boolean(incoming.superChatOnly) : current.superChatOnly,
            jail: { ...current.jail, ...(incoming.jail || {}) },
            customAnimations: incoming.customAnimations !== undefined ? incoming.customAnimations : current.customAnimations,
            customCommands: incoming.customCommands !== undefined ? incoming.customCommands : current.customCommands,
            customResources: { ...current.customResources, ...(incoming.customResources || {}) }
        };
        saveGlobalConfig(merged);
        io.emit('globalConfigUpdated', merged);
        res.json({ success: true, message: 'Configuración guardada en config.cfg', globalConfig: merged });
    } catch (err) {
        res.status(400).json({ success: false, message: 'Error al guardar config.cfg: ' + err.message });
    }
});

// Connection Total
io.on('connection', (socket) => {
    const config = loadConfig();
    const globalConfig = loadGlobalConfig();

    const avatarList = Array.from(activeAvatars.values()).map(a => {
        const profile = getUserProfile(config, a.id);
        a.banned = profile.banned;
        a.cosmetics = { hat: profile.hat, other: profile.other };
        return a;
    });

    socket.emit('initGlobalConfig', globalConfig);
    socket.emit('initAvatars', avatarList);

    socket.on('setStreamId', (liveId) => {
        startChatListener(liveId);
        socket.emit('status', { success: true, message: `Connecting to ${liveId}` });
    });
});

// State Listener
server.listen(3000, () => {
    console.log('Server Running in http://localhost:3000');
    console.log('Control Panel in http://localhost:3000/admin.html');
});