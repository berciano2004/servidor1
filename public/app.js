// Check session
async function checkSession() {
    try {
        const res = await fetch('/api/me');
        if (!res.ok) throw new Error('Not logged in');
        const data = await res.json();
        return data;
    } catch (e) {
        return null;
    }
}

// Redirects based on page and session
async function initSession() {
    const user = await checkSession();
    const path = window.location.pathname;

    if (!user && !path.includes('login.html')) {
        window.location.href = 'login.html';
    }
    
    if (user && path.includes('login.html')) {
        window.location.href = 'index.html';
    }

    if (user && path.includes('admin.html') && !user.isAdmin) {
        window.location.href = 'index.html';
    }

    return user;
}

// Format Date
function formatDate(dateStr) {
    const d = new Date(dateStr);
    return isNaN(d) ? dateStr : d.toLocaleString();
}

document.addEventListener('DOMContentLoaded', async () => {
    const user = await initSession();

    // -- LOGIN PAGE --
    if (window.location.pathname.includes('login.html')) {
        const form = document.getElementById('login-form');
        const errorMsg = document.getElementById('error-msg');

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const u = form.username.value;
            const p = form.password.value;

            // Try login first
            let res = await fetch('/api/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: u, password: p })
            });

            // If login fails, try register
            if (!res.ok) {
                res = await fetch('/api/register', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username: u, password: p })
                });

                if (!res.ok) {
                    const err = await res.json();
                    errorMsg.textContent = err.error || "Error al autenticar";
                    return;
                }
            }

            // Success
            window.location.href = 'index.html';
        });
    }

    // -- GLOBAL LOGOUT --
    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
            await fetch('/api/logout', { method: 'POST' });
            window.location.href = 'login.html';
        });
    }

    // -- MAIN CHAT PAGE --
    if (window.location.pathname === '/' || window.location.pathname.includes('index.html')) {
        if (!user) return; // Prevent errors if not loaded

        document.getElementById('welcome-msg').textContent = `Hola, ${user.username}`;
        if (user.isAdmin) {
            document.getElementById('admin-link').classList.remove('hidden');
        }

        const socket = io();
        const messagesDiv = document.getElementById('messages');
        const chatInput = document.getElementById('chat-input');
        const sendBtn = document.getElementById('send-btn');
        const fileInput = document.getElementById('file-input');
        const aiBtn = document.getElementById('ai-btn');

        function appendMessage(msg) {
            const div = document.createElement('div');
            const isMe = msg.user_id === user.id;
            div.className = `msg ${isMe ? 'me' : 'other'}`;
            
            let html = `<div class="msg-header">${msg.username} - ${formatDate(msg.created_at || new Date())}</div>`;
            
            if (msg.type === 'text') {
                html += `<div>${msg.content}</div>`;
            } else if (msg.type === 'image') {
                if (msg.content) html += `<div>${msg.content}</div>`;
                html += `<img src="${msg.media_url}" class="msg-img" alt="Image">`;
            }

            div.innerHTML = html;
            messagesDiv.appendChild(div);
            messagesDiv.scrollTop = messagesDiv.scrollHeight;
        }

        socket.on('history', (msgs) => {
            messagesDiv.innerHTML = '';
            msgs.forEach(appendMessage);
        });

        socket.on('chat message', (msg) => {
            appendMessage(msg);
        });

        // Send Text Message
        const sendText = () => {
            const val = chatInput.value.trim();
            if (!val) return;
            socket.emit('chat message', JSON.stringify({ type: 'text', content: val }));
            chatInput.value = '';
        };

        sendBtn.addEventListener('click', sendText);
        chatInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') sendText();
        });

        // Upload Photo
        fileInput.addEventListener('change', async () => {
            const file = fileInput.files[0];
            if (!file) return;

            const fd = new FormData();
            fd.append('photo', file);

            const res = await fetch('/api/upload', {
                method: 'POST',
                body: fd
            });
            if (!res.ok) alert("Error subiendo imagen");
            fileInput.value = '';
        });

        // Generate AI Photo via Puter.js
        aiBtn.addEventListener('click', async () => {
            const prompt = chatInput.value.trim();
            if (!prompt) {
                alert("Por favor, escribe un prompt para la IA en el chat primero.");
                return;
            }

            aiBtn.disabled = true;
            aiBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
            try {
                // Generar imagen con Puter (returns an HTMLImageElement)
                const imgElement = await puter.ai.txt2img(prompt);
                
                // Extraer el blob de la imagen generada
                const blob = await fetch(imgElement.src).then(r => r.blob());
                const imageFile = new File([blob], 'ai-generated.png', { type: 'image/png' });
                
                const fd = new FormData();
                fd.append('photo', imageFile);
                
                const res = await fetch('/api/upload', {
                    method: 'POST',
                    body: fd
                });
                
                if (!res.ok) throw new Error("Error al subir la imagen generada");
                
                chatInput.value = ''; // limpiar input
            } catch (err) {
                console.error(err);
                alert("Error generando o subiendo imagen IA: " + err.message);
            } finally {
                aiBtn.disabled = false;
                aiBtn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> AI';
            }
        });
    }

    // -- ADMIN PAGE --
    if (window.location.pathname.includes('admin.html')) {
        if (!user || (!user.isAdmin)) return;

        const loadAdminData = async () => {
            const usersRes = await fetch('/api/admin/users');
            const users = await usersRes.json();
            const uTbody = document.getElementById('users-tbody');
            uTbody.innerHTML = '';
            users.forEach(u => {
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td>${u.id}</td>
                    <td>${u.username}</td>
                    <td>${u.is_admin ? 'Admin' : 'User'}</td>
                    <td>${formatDate(u.created_at)}</td>
                    <td><button class="btn-danger" onclick="deleteUser(${u.id})">Borrar</button></td>
                `;
                uTbody.appendChild(tr);
            });

            const msgRes = await fetch('/api/admin/messages');
            const messages = await msgRes.json();
            const mTbody = document.getElementById('messages-tbody');
            mTbody.innerHTML = '';
            messages.forEach(m => {
                const tr = document.createElement('tr');
                let content = m.content || '';
                if (m.type === 'image') {
                    content += `<br><img src="${m.media_url}" alt="Img">`;
                }
                tr.innerHTML = `
                    <td>${m.id}</td>
                    <td>${m.username}</td>
                    <td>${content}</td>
                    <td><button class="btn-danger" onclick="deleteMessage(${m.id})">Borrar</button></td>
                `;
                mTbody.appendChild(tr);
            });
        };

        window.deleteUser = async (id) => {
            if(!confirm('Borrar usuario?')) return;
            await fetch(`/api/admin/users/${id}`, { method: 'DELETE' });
            loadAdminData();
        };

        window.deleteMessage = async (id) => {
            if(!confirm('Borrar mensaje?')) return;
            await fetch(`/api/admin/messages/${id}`, { method: 'DELETE' });
            loadAdminData();
        };

        loadAdminData();
    }
});
