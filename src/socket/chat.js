const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const Message = require('../models/Message');
const User = require('../models/User');
const Conversation = require('../models/Conversation');
const Project = require('../models/Project');
const { uploadBase64ToCloudinary } = require('../middleware/upload');
const connectionLogs = new Map(); 
const userConnectionHistory = new Map();
const activeUsers = new Map(); 
const socketToUser = new Map();
const typingUsers = new Map();
const onlineUsers = new Map();
const recentMessageAckCache = new Map();
const validationCache = new Map();
let ioInstance = null;

const initChat = (io) => {
    ioInstance = io;

    io.use((socket, next) => {
        const connectionId = Date.now();
        connectionLogs.set(socket.id, {
            id: connectionId,
            handshake: {
                headers: socket.handshake.headers,
                auth: { ...socket.handshake.auth, token: socket.handshake.auth?.token ? '***REDACTED***' : null },
                time: socket.handshake.time,
                address: socket.handshake.address,
                xdomain: socket.handshake.xdomain,
                secure: socket.handshake.secure,
                url: socket.handshake.url
            },
            connectedAt: new Date(),
            user: null,
            events: []
        });
        next();
    });

    io.use(async (socket, next) => {
        const token = socket.handshake.auth?.token ||
            socket.handshake.headers?.authorization?.replace('Bearer ', '');

        const logEntry = connectionLogs.get(socket.id);
        logEntry.events.push({
            type: 'AUTH_START',
            timestamp: new Date(),
            tokenPresent: !!token
        });

        if (!token) {
            logEntry.events.push({
                type: 'AUTH_FAILED',
                timestamp: new Date(),
                reason: 'No token provided'
            });
            return next(new Error('Authentication error: No token provided'));
        }

        try {
            const decoded = jwt.verify(token, process.env.JWT_SECRET);
            const user = await User.findById(decoded.id)
                .select('firstName lastName role employeeId email profilePicture department organization status isOnline lastSeen lastActive');

            if (!user) {
                logEntry.events.push({
                    type: 'AUTH_FAILED',
                    timestamp: new Date(),
                    reason: 'User not found',
                    userId: decoded.id
                });
                return next(new Error('Authentication error: User not found'));
            }

            socket.user = {
                id: user._id.toString(),
                firstName: user.firstName,
                lastName: user.lastName,
                fullName: `${user.firstName} ${user.lastName}`.trim(),
                role: user.role,
                employeeId: user.employeeId,
                email: user.email,
                avatar: user.profilePicture?.url || '/default-avatar.png',
                department: user.department,
                organization: user.organization ? user.organization.toString() : null,
                status: user.status || 'active',
                isOnline: user.isOnline || false,
                lastSeen: user.lastSeen,
                lastActive: user.lastActive
            };

            logEntry.user = { ...socket.user, id: socket.user.id };
            logEntry.events.push({
                type: 'AUTH_SUCCESS',
                timestamp: new Date(),
                userId: socket.user.id,
                userEmail: socket.user.email
            });

            next();
        } catch (err) {
            logEntry.events.push({
                type: 'AUTH_ERROR',
                timestamp: new Date(),
                error: err.message,
                stack: err.stack
            });
            console.error('❌ Socket auth error:', err.message);
            next(new Error('Authentication error: ' + err.message));
        }
    });

    io.on('connection', (socket) => {
        const { id, firstName, lastName, role, fullName, avatar, email } = socket.user;
        const userId = id.toString();

        const logEntry = connectionLogs.get(socket.id);
        logEntry.events.push({
            type: 'CONNECTION_ESTABLISHED',
            timestamp: new Date(),
            userId,
            fullName
        });

        // Store connection history
        if (!userConnectionHistory.has(userId)) {
            userConnectionHistory.set(userId, []);
        }

        userConnectionHistory.get(userId).push({
            socketId: socket.id,
            connectedAt: new Date(),
            userAgent: socket.handshake.headers['user-agent'],
            ip: socket.handshake.address
        });

        // Track active users
        if (!activeUsers.has(userId)) {
            activeUsers.set(userId, new Set());
        }
        activeUsers.get(userId).add(socket.id);
        socketToUser.set(socket.id, userId);
        deliverPendingMessages(userId, io);

        // Update user's online status in database.
        // `socketIds` uses a subdocument shape ({ socketId, connectedAt, ... }),
        // so we $push a matching object (a bare string would fail to cast and
        // silently leave the array empty).
        User.findByIdAndUpdate(userId, {
            isOnline: true,
            lastSeen: null,
            lastActive: new Date(),
            $push: {
                socketIds: {
                    socketId: socket.id,
                    connectedAt: new Date(),
                    userAgent: socket.handshake.headers['user-agent'] || null,
                    platform: socket.handshake.auth?.platform || null
                }
            }
        }, { new: true })
            .then(updatedUser => {
                console.log(`📊 User ${fullName} online status updated:`, {
                    isOnline: updatedUser.isOnline,
                    lastActive: updatedUser.lastActive
                });
            })
            .catch(err => {
                console.error('❌ Failed to update user online status:', err.message);
            });

        // Store online user info
        onlineUsers.set(userId, {
            ...socket.user,
            socketId: socket.id,
            connectedAt: new Date(),
            isOnline: true
        });

        // Emit online status to relevant users
        emitOnlineStatus(userId, true, io);

        // Load user's active conversations
        loadUserConversations(userId, socket);

        // ==================== DEBUG EVENTS ====================

        socket.on('debug-ping', (data) => {
            socket.emit('debug-pong', {
                timestamp: Date.now(),
                socketId: socket.id,
                userId,
                serverTime: new Date().toISOString(),
                data: data
            });
        });

        socket.on('get-connection-info', () => {
            socket.emit('connection-info', {
                socketId: socket.id,
                userId,
                userInfo: socket.user,
                connectedAt: logEntry.connectedAt,
                events: logEntry.events,
                activeUsersCount: activeUsers.size,
                onlineUsersCount: onlineUsers.size
            });
        });

        // Project Chat Room Handlers
        socket.on('join_project', async (projectId) => {
            if (!projectId || !mongoose.Types.ObjectId.isValid(projectId)) {
                return socket.emit('error', { type: 'INVALID_PROJECT_ID', message: 'Invalid project ID' });
            }

            try {
                const project = await Project.findById(projectId).select('organization manager teamMembers');
                if (!project) {
                    return socket.emit('error', { type: 'PROJECT_NOT_FOUND', message: 'Project not found' });
                }

                // Verify organization match
                const userOrg = socket.user.organization;
                const projectOrg = project.organization ? project.organization.toString() : null;
                if (userOrg && projectOrg && userOrg !== projectOrg) {
                    return socket.emit('error', { type: 'UNAUTHORIZED', message: 'Access denied to cross-tenant project' });
                }

                // Verify user access (admin roles, manager, or active team member)
                const adminRoles = ['admin', 'superadmin', 'hr_admin', 'hr'];
                const isPriv = adminRoles.includes(socket.user.role);
                const isManager = project.manager && project.manager.toString() === userId;
                const isMember = project.teamMembers?.some(
                    m => m.isActive && m.employee && m.employee.toString() === userId
                );

                if (!isPriv && !isManager && !isMember) {
                    return socket.emit('error', { type: 'UNAUTHORIZED', message: 'You are not a member of this project' });
                }

                socket.join(`project_${projectId}`);
                console.log(`User ${userId} joined room project_${projectId}`);
            } catch (err) {
                console.error(`Error joining project room ${projectId}:`, err.message);
                socket.emit('error', { type: 'JOIN_ERROR', message: 'Failed to join project room' });
            }
        });

        socket.on('leave_project', (projectId) => {
            if (projectId) {
                socket.leave(`project_${projectId}`);
                console.log(`User ${userId} left room project_${projectId}`);
            }
        });

        // Add this socket event handler in your Socket.IO server:
        socket.on('load-messages', async (data) => {
            const { conversationId, page = 1, limit = 50 } = data;
            const userId = socket.user.id;

            try {
                // Verify user is part of conversation
                const conversation = await Conversation.findOne({
                    _id: conversationId,
                    'participants.user': userId
                });

                if (!conversation) {
                    return socket.emit('error', {
                        type: 'UNAUTHORIZED',
                        message: 'Not authorized to access this conversation'
                    });
                }

                const messages = await Message.find({
                    conversationId: conversationId
                })
                    .sort({ timestamp: -1 }) // Newest first for pagination
                    .skip((page - 1) * limit)
                    .limit(limit)
                    .lean();

                // Reverse back to chronological order (oldest -> newest)
                const chronological = messages.reverse();

                // Format messages
                const formattedMessages = chronological.map(msg => formatMessage(msg));

                // FIXED: Send as object, not array
                socket.emit('messages-loaded', {
                    success: true,
                    conversationId: conversationId,
                    messages: formattedMessages,
                    page: page,
                    limit: limit,
                    total: formattedMessages.length,
                    hasMore: formattedMessages.length === limit,
                    timestamp: new Date().toISOString()
                });

            } catch (err) {
                console.error('💥 Error loading messages:', err);
                socket.emit('error', {
                    type: 'LOAD_MESSAGES_FAILED',
                    message: 'Failed to load messages',
                    error: err.message
                });
            }
        });

        /* ==================== CHAT HISTORY (per-user, paginated) ==================== */

        socket.on('load-history', async ({ targetUserId, page = 1, limit = 50 } = {}) => {
            const requesterId = socket.user.id;

            try {
                if (!targetUserId) {
                    return socket.emit('error', {
                        type: 'LOAD_HISTORY_FAILED',
                        message: 'targetUserId is required',
                    });
                }

                // 1. Find (or create) the direct conversation between the two users
                let conversation = await Conversation.findOne({
                    type: 'direct',
                    participants: {
                        $all: [
                            { $elemMatch: { user: requesterId } },
                            { $elemMatch: { user: targetUserId } },
                        ],
                    },
                }).select('_id');

                if (!conversation) {
                    // No conversation yet → return empty page, but tell client to stop paginating
                    return socket.emit('chat-history', {
                        targetUserId,
                        messages: [],
                        page,
                        limit,
                        hasMore: false,
                        timestamp: new Date().toISOString(),
                    });
                }

                // 2. Fetch page of messages, newest-first so page 1 = most recent
                const skip = Math.max(0, (page - 1) * limit);

                // IMPORTANT: sort DESC here, then reverse before sending.
                // This way page 1 = latest 50, page 2 = previous 50, etc.
                const raw = await Message.find({ conversationId: conversation._id })
                    .sort({ timestamp: -1 })
                    .skip(skip)
                    .limit(limit + 1) // +1 to detect hasMore
                    .lean();

                const hasMore = raw.length > limit;
                const pageSlice = hasMore ? raw.slice(0, limit) : raw;

                // Reverse to chronological order (oldest → newest) for the UI
                const chronological = pageSlice.reverse();

                // 3. Format using your existing helper
                const messages = chronological.map((m) => ({
                    ...formatMessage(m),
                    // client expects `_id` and `fromRole` — add them
                    _id: m._id.toString(),
                    fromRole: m.senderRole,
                    to: m.to?.toString(),
                    from: m.sender?.toString(),
                    readAt: m.readAt || null,
                }));

                socket.emit('chat-history', {
                    targetUserId,
                    messages,
                    page,
                    limit,
                    hasMore,
                    timestamp: new Date().toISOString(),
                });
            } catch (err) {
                console.error('💥 load-history error:', err);
                socket.emit('error', {
                    type: 'LOAD_HISTORY_FAILED',
                    message: 'Failed to load chat history',
                    error: err.message,
                });
            }
        });

        // ==================== CONNECTION TESTING ====================

        socket.on('test-connection', ({ targetUserId }) => {
            const targetSockets = activeUsers.get(targetUserId);
            const targetUser = onlineUsers.get(targetUserId);

            const response = {
                timestamp: new Date().toISOString(),
                fromUser: {
                    id: userId,
                    name: fullName,
                    socketId: socket.id
                },
                toUser: {
                    id: targetUserId,
                    isOnline: !!targetSockets,
                    socketIds: targetSockets ? Array.from(targetSockets) : [],
                    userInfo: targetUser
                },
                connectionStatus: targetSockets ? 'TARGET_ONLINE' : 'TARGET_OFFLINE',
                message: targetSockets ?
                    `User is online with ${targetSockets.size} connection(s)` :
                    'User is offline'
            };

            socket.emit('test-connection-result', response);

            // If target is online, also notify them
            if (targetSockets) {
                targetSockets.forEach(targetSocketId => {
                    io.to(targetSocketId).emit('connection-test-received', {
                        from: userId,
                        fromName: fullName,
                        timestamp: new Date().toISOString()
                    });
                });
            }
        });

        // ==================== DIRECT MESSAGES (1:1) ====================

        socket.on('send-message', async (data) => {
            const startTime = Date.now();
            const { toUserId, text, attachment, clientId } = data;
            const sender = socket.user;

            logEntry.events.push({
                type: 'MESSAGE_SEND_ATTEMPT',
                timestamp: new Date(),
                toUserId,
                hasText: !!text,
                hasAttachment: !!attachment,
                clientId
            });

            try {
                if (!toUserId) {
                    throw new Error('Recipient ID is required');
                }

                // Deduplicate retried send-message events with the same clientId
                if (clientId) {
                    const dedupKey = `${sender.id}:${clientId}`;
                    const cachedAck = recentMessageAckCache.get(dedupKey);
                    if (cachedAck && Date.now() - cachedAck.ts < 120000) {
                        socket.emit('message-sent', cachedAck.payload);
                        return;
                    }
                }

                // Validate communication & lookup conversation in parallel
                const [canCommunicate, existingConversation] = await Promise.all([
                    validateCommunication(sender.id, toUserId),
                    Conversation.findOne({
                        type: 'direct',
                        participants: {
                            $all: [
                                { $elemMatch: { user: sender.id } },
                                { $elemMatch: { user: toUserId } }
                            ]
                        }
                    }).sort({ messageCount: -1, updatedAt: -1 }),
                ]);
                if (!canCommunicate) {
                    throw new Error('Not authorized to communicate with this user');
                }

                let attachmentData = null;

                // ============================================================
                // ATTACHMENT HANDLING
                // ============================================================
                // Case 1: Pre-uploaded via HTTP (PREFERRED — frontend already
                //         sent file to Cloudinary and got back url + publicId)
                // ============================================================
                if (attachment && attachment.url && attachment.publicId) {
                    attachmentData = {
                        type: attachment.type || 'file',
                        url: attachment.url,
                        publicId: attachment.publicId,
                        width: attachment.width || null,
                        height: attachment.height || null,
                        size: attachment.size || 0,
                        filename: attachment.filename || attachment.fileName || `file_${Date.now()}`,
                        mimeType: attachment.mimeType || 'application/octet-stream'
                    };
                }
                // ============================================================
                // Case 2: Base64 image needs uploading (legacy fallback)
                // ============================================================
                else if (attachment && attachment.type === 'image' && attachment.base64) {
                    try {
                        const uploadResult = await uploadBase64ToCloudinary(attachment.base64, {
                            folder: 'chat_images',
                            resource_type: 'image'
                        });

                        attachmentData = {
                            type: 'image',
                            url: uploadResult.url,
                            publicId: uploadResult.publicId,
                            width: uploadResult.width,
                            height: uploadResult.height,
                            size: attachment.size || 0,
                            filename: attachment.filename || `image_${Date.now()}`,
                            mimeType: attachment.mimeType || 'image/jpeg'
                        };
                    } catch (uploadErr) {
                        console.error('❌ Image upload failed:', uploadErr);
                        throw new Error('Failed to upload image');
                    }
                }

                // Use pre-fetched conversation (or create if none exists)
                let conversation = existingConversation;

                // If no conversation exists, create one
                if (!conversation) {
                    conversation = new Conversation({
                        type: 'direct',
                        isDirect: true,
                        ...(sender.organization ? { organization: sender.organization } : {}),
                        participants: [
                            { user: sender.id, role: 'member', joinedAt: new Date() },
                            { user: toUserId, role: 'member', joinedAt: new Date() }
                        ],
                        name: 'Direct Chat',
                        createdBy: sender.id,
                        settings: {
                            isPublic: false,
                            approvalRequired: false
                        }
                    });
                    await conversation.save();


                    // Notify both users about new conversation
                    io.to(`user:${sender.id}`).to(`user:${toUserId}`).emit('new-conversation', {
                        conversation: formatConversation(conversation, userId)
                    });
                } else if (sender.organization && !conversation.organization) {
                    conversation.organization = sender.organization;
                }

                // ============================================================
                // Determine message type based on attachment
                // ============================================================
                let resolvedMessageType = 'text';
                if (attachmentData) {
                    if (attachmentData.type === 'image') resolvedMessageType = 'image';
                    else if (attachmentData.type === 'video') resolvedMessageType = 'video';
                    else if (attachmentData.type === 'audio') resolvedMessageType = 'audio';
                    else resolvedMessageType = 'file';
                }

                // Check if recipient is online BEFORE building message
                const recipientSockets = activeUsers.get(toUserId);
                const isRecipientOnline = recipientSockets?.size > 0;
                const nowTs = new Date();

                // Create message (with deliveredAt already set if recipient is online)
                const message = new Message({
                    sender: sender.id,
                    to: toUserId,
                    conversationId: conversation._id,
                    text: text || '',
                    messageType: resolvedMessageType,
                    senderName: fullName,
                    senderRole: role,
                    senderAvatar: avatar,
                    attachment: attachmentData,
                    deliveredAt: isRecipientOnline ? nowTs : undefined,
                    metadata: {
                        clientId,
                        timestamp: nowTs.toISOString(),
                        socketId: socket.id
                    }
                });

                // Update conversation last message
                conversation.lastMessage = {
                    messageId: message._id,
                    text: text || (attachmentData
                        ? (attachmentData.type === 'image' ? '📷 Photo' : '📎 Attachment')
                        : ''),
                    senderId: sender.id,
                    senderName: fullName,
                    timestamp: message.timestamp || nowTs,
                    messageType: message.messageType
                };
                conversation.messageCount += 1;
                conversation.updatedAt = nowTs;

                const formattedMessage = formatMessage(message, sender);

                logEntry.events.push({
                    type: 'MESSAGE_PROCESSED',
                    timestamp: nowTs,
                    messageId: message._id.toString(),
                    recipientOnline: isRecipientOnline,
                    recipientSocketCount: recipientSockets?.size || 0,
                    processingTime: Date.now() - startTime
                });

                // Emit immediately for real-time delivery
                if (recipientSockets?.size) {
                    const deliveredIso = (message.deliveredAt || nowTs).toISOString();
                    recipientSockets.forEach(sid => {
                        io.to(sid).emit('receive-message', {
                            ...formattedMessage,
                            conversationId: conversation._id.toString(),
                            delivered: true,
                            deliveredAt: deliveredIso
                        });
                    });

                    socket.emit('message-delivered', {
                        messageId: message._id.toString(),
                        deliveredAt: deliveredIso,
                        conversationId: conversation._id.toString(),
                        recipientOnline: true
                    });
                } else {
                    socket.emit('message-queued', {
                        messageId: message._id.toString(),
                        conversationId: conversation._id.toString(),
                        recipientOnline: false,
                        timestamp: nowTs.toISOString()
                    });
                }

                // Confirm to sender immediately
                const sentPayload = {
                    ...formattedMessage,
                    conversationId: conversation._id.toString(),
                    sentAt: nowTs.toISOString()
                };
                if (clientId) {
                    recentMessageAckCache.set(`${sender.id}:${clientId}`, {
                        ts: Date.now(),
                        payload: sentPayload,
                    });
                    if (recentMessageAckCache.size > 2000) {
                        const firstKey = recentMessageAckCache.keys().next().value;
                        if (firstKey) recentMessageAckCache.delete(firstKey);
                    }
                }
                socket.emit('message-sent', sentPayload);

                // Update conversation list for both users immediately
                io.to(`user:${sender.id}`).to(`user:${toUserId}`).emit('conversation-updated', {
                    conversationId: conversation._id.toString(),
                    lastMessage: formattedMessage,
                    updatedAt: conversation.updatedAt,
                    recipientOnline: isRecipientOnline
                });

                // Persist message & conversation in parallel after real-time emit
                await Promise.all([
                    message.save(),
                    conversation.save(),
                ]);

                // Dispatch push notification to recipient (respects NotificationPreference: messages category, push switch, quiet hours)
                try {
                    const notificationService = require('../firebase/notificationService');
                    const senderDisplayName = fullName || sender.name || 'Someone';
                    const previewText = text || (attachmentData
                        ? (attachmentData.type === 'image' ? '📷 Photo' : '📎 Attachment')
                        : 'New message');

                    notificationService.sendFcmToUsers({
                        userIds: [toUserId],
                        title: `💬 ${senderDisplayName}`,
                        body: previewText,
                        type: 'message',
                        data: {
                            type: 'message',
                            conversationId: conversation._id.toString(),
                            messageId: message._id.toString(),
                            senderId: String(sender.id),
                            senderName: senderDisplayName,
                            click_action: 'FLUTTER_NOTIFICATION_CLICK',
                        },
                    }).catch(pushErr => {
                        console.warn('[chat/push] direct message push error:', pushErr.message);
                    });
                } catch (pushErr) {
                    console.warn('[chat/push] direct message push dispatch failed:', pushErr.message);
                }

                // If recipient is HR and marked unavailable, send an alert message
                // into the chat when this conversation has prior history.
                try {
                    const hrRecipient = await User.findById(toUserId)
                        .select('firstName lastName role isAvailable availabilityStatus nextAvailableAt profilePicture')
                        .lean();
                    const hrRole = String(hrRecipient?.role || '').toLowerCase();
                    const isHrRecipient = hrRole === 'hr_admin' || hrRole === 'hr';
                    if (isHrRecipient && hrRecipient.isAvailable === false && conversation.messageCount > 1) {
                        const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000);
                        const recentAlert = await Message.findOne({
                            conversationId: conversation._id,
                            'metadata.isAvailabilityAlert': true,
                            timestamp: { $gte: tenMinAgo },
                        }).lean();

                        if (!recentAlert) {
                            const hrName = `${hrRecipient.firstName || ''} ${hrRecipient.lastName || ''}`.trim() || 'HR';
                            const statusText = hrRecipient.availabilityStatus
                                ? ` (${hrRecipient.availabilityStatus})`
                                : '';
                            const nextText = hrRecipient.nextAvailableAt
                                ? ` Next available: ${new Date(hrRecipient.nextAvailableAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}.`
                                : '';
                            const alertText = `${hrName} is currently not available${statusText}.${nextText}`;

                            const alertMsg = new Message({
                                sender: hrRecipient._id,
                                to: sender.id,
                                conversationId: conversation._id,
                                text: alertText,
                                messageType: 'system',
                                senderName: hrName,
                                senderRole: hrRecipient.role || 'hr_admin',
                                senderAvatar: hrRecipient.profilePicture || '/default-avatar.png',
                                metadata: {
                                    isAvailabilityAlert: true,
                                    nextAvailableAt: hrRecipient.nextAvailableAt || null,
                                },
                            });
                            await alertMsg.save();

                            const formattedAlert = {
                                _id: alertMsg._id.toString(),
                                id: alertMsg._id.toString(),
                                conversationId: conversation._id.toString(),
                                senderId: hrRecipient._id.toString(),
                                senderName: hrName,
                                senderRole: alertMsg.senderRole,
                                senderAvatar: alertMsg.senderAvatar,
                                toUserId: sender.id.toString(),
                                text: alertText,
                                messageType: 'system',
                                timestamp: alertMsg.timestamp,
                                status: 'delivered',
                                metadata: alertMsg.metadata,
                            };

                            io.to(`user:${sender.id}`).emit('receive-message', formattedAlert);
                        }
                    }
                } catch (availErr) {
                    console.warn('[chat/availability-alert] error:', availErr.message);
                }

            } catch (err) {
                console.error('💥 send-message error:', err);
                logEntry.events.push({
                    type: 'MESSAGE_SEND_ERROR',
                    timestamp: new Date(),
                    error: err.message,
                    stack: err.stack
                });
                socket.emit('error', {
                    type: 'MESSAGE_SEND_FAILED',
                    message: 'Failed to send message',
                    error: err.message,
                    clientId: data.clientId
                });
            }
        });

        // ==================== TYPING INDICATORS ====================

        socket.on('typing-start', ({ toUserId, conversationId }) => {

            const receiverSockets = activeUsers.get(toUserId);
            if (receiverSockets?.size) {
                receiverSockets.forEach(sid => {
                    io.to(sid).emit('user-typing', {
                        fromUserId: userId,
                        fromName: fullName,
                        conversationId: conversationId || null
                    });
                });
            }

            // Clear existing timeout
            const existing = typingUsers.get(socket.id);
            if (existing?.timeout) clearTimeout(existing.timeout);

            // Set timeout to auto-stop typing after 3 seconds
            const timeout = setTimeout(() => {
                socket.emit('typing-stop', { toUserId });
            }, 3000);

            typingUsers.set(socket.id, {
                target: toUserId,
                type: 'direct',
                conversationId,
                timeout: timeout
            });
        });

        socket.on('typing-stop', ({ toUserId }) => {

            const receiverSockets = activeUsers.get(toUserId);
            if (receiverSockets?.size) {
                receiverSockets.forEach(sid => {
                    io.to(sid).emit('user-stopped-typing', {
                        fromUserId: userId,
                        conversationId: null
                    });
                });
            }

            const existing = typingUsers.get(socket.id);
            if (existing?.timeout) clearTimeout(existing.timeout);
            typingUsers.delete(socket.id);
        });

        // ==================== CONNECTION MONITORING ====================

        socket.on('get-online-status', ({ userIds }) => {

            const statuses = {};
            userIds.forEach(userId => {
                statuses[userId] = activeUsers.has(userId);
            });

            socket.emit('online-status-response', {
                statuses,
                timestamp: new Date().toISOString()
            });
        });

        socket.on('update-presence', ({ status }) => {

            // Emit presence change to relevant users
            Conversation.find({
                'participants.user': userId,
                type: 'direct'
            })
                .then(conversations => {
                    conversations.forEach(conv => {
                        const otherParticipant = conv.participants.find(p => p.user.toString() !== userId);
                        if (otherParticipant) {
                            const recipientSockets = activeUsers.get(otherParticipant.user.toString());
                            if (recipientSockets) {
                                recipientSockets.forEach(sid => {
                                    io.to(sid).emit('user-presence-changed', {
                                        userId,
                                        isOnline: status === 'online',
                                        timestamp: new Date().toISOString()
                                    });
                                });
                            }
                        }
                    });
                });
        });

        // Add this event for loading conversations
        socket.on('load-conversations', () => {
            loadUserConversations(userId, socket);
        });

        socket.on('mark-conversation-read', ({ conversationId }) => {
            if (!conversationId) return;
            const now = new Date();
            Promise.all([
                Conversation.findByIdAndUpdate(conversationId, {
                    $set: { 'lastMessage.readBy': userId }
                }),
                Message.updateMany(
                    {
                        conversationId,
                        sender: { $ne: userId },
                        readBy: { $ne: userId },
                    },
                    {
                        $addToSet: { readBy: userId },
                        $set: { readAt: now },
                    }
                ),
            ]).catch(console.error);
        });

        socket.on('mark-as-read', async ({ messageId }) => {
            try {

                const message = await Message.findById(messageId);
                if (!message) return;

                // Add user to readBy if not already there
                if (!message.readBy.includes(userId)) {
                    message.readBy.push(userId);
                    message.readAt = new Date();
                    await message.save();

                    // Notify sender that their message was read
                    const senderSockets = activeUsers.get(message.sender.toString());
                    if (senderSockets?.size) {
                        senderSockets.forEach(sid => {
                            io.to(sid).emit('message-read', {
                                messageId: message._id.toString(),
                                readBy: userId,
                                readAt: message.readAt.toISOString(),
                                conversationId: message.conversationId.toString()
                            });
                        });
                    }
                }
            } catch (err) {
                console.error('❌ Error marking message as read:', err);
            }
        });

        socket.on('get-online-users', () => {
            const users = Array.from(onlineUsers.entries()).map(([id, user]) => ({
                id,
                name: user.fullName,
                role: user.role,
                avatar: user.avatar,
                isOnline: true,
                socketCount: activeUsers.get(id)?.size || 0,
                lastActive: user.lastActive
            }));

            socket.emit('online-users-list', {
                users,
                total: users.length,
                timestamp: new Date().toISOString()
            });
        });

        socket.on('check-user-status', ({ userId: targetUserId }) => {
            const isOnline = activeUsers.has(targetUserId);
            const user = onlineUsers.get(targetUserId);

            socket.emit('user-status-response', {
                userId: targetUserId,
                isOnline,
                userInfo: user,
                socketCount: isOnline ? activeUsers.get(targetUserId).size : 0,
                timestamp: new Date().toISOString()
            });
        });

        // ==================== GROUP MESSAGES ====================

        // Add to socket events in your Socket.IO server
        socket.on('send-group-message', async (data) => {
            const { groupId, text, attachment, clientId } = data;
            const sender = socket.user;

            try {
                // Get group
                const group = await Conversation.findById(groupId);
                if (!group || group.type !== 'group') {
                    throw new Error('Group not found');
                }

                // Check if user is member of group
                const isMember = group.participants.some(p =>
                    p.user.toString() === sender.id
                );

                if (!isMember) {
                    throw new Error('Not a member of this group');
                }

                let attachmentData = null;

                // Handle image upload
                if (attachment && attachment.type === 'image' && attachment.base64) {
                    const uploadResult = await uploadBase64ToCloudinary(attachment.base64, {
                        folder: 'group_chat_images',
                        resource_type: 'image'
                    });

                    attachmentData = {
                        type: 'image',
                        url: uploadResult.url,
                        publicId: uploadResult.publicId,
                        width: uploadResult.width,
                        height: uploadResult.height,
                        size: attachment.size || 0,
                        filename: attachment.filename || `image_${Date.now()}`,
                        mimeType: attachment.mimeType || 'image/jpeg'
                    };
                }

                // Create message
                const nowTs = new Date();
                const message = new Message({
                    sender: sender.id,
                    conversationId: groupId,
                    text: text || '',
                    messageType: attachmentData ? 'image' : 'text',
                    senderName: sender.fullName,
                    senderRole: sender.role,
                    senderAvatar: sender.avatar,
                    attachment: attachmentData,
                    metadata: {
                        clientId,
                        isGroup: true,
                        timestamp: nowTs.toISOString(),
                        socketId: socket.id
                    }
                });

                // Update group last message
                group.lastMessage = {
                    messageId: message._id,
                    text: text || (attachmentData ? 'Sent an image' : ''),
                    senderId: sender.id,
                    senderName: sender.fullName,
                    timestamp: message.timestamp || nowTs,
                    messageType: message.messageType
                };
                group.messageCount += 1;
                group.updatedAt = nowTs;

                // Format message
                const formattedMessage = {
                    ...message.toObject(),
                    _id: message._id.toString(),
                    timestamp: (message.timestamp || nowTs).toISOString(),
                    metadata: {
                        ...message.metadata,
                        isGroup: true,
                        groupId: groupId
                    }
                };

                // Send to all group members who are online immediately
                const onlineMembers = [];

                for (const participant of group.participants) {
                    const uid = participant.user?.toString();
                    if (!uid || uid === sender.id) continue;

                    const memberSockets = activeUsers.get(uid);
                    if (!(memberSockets instanceof Set) || memberSockets.size === 0) continue;

                    memberSockets.forEach(sid => {
                        io.to(sid).emit('receive-group-message', {
                            ...formattedMessage,
                            conversationId: groupId,
                            groupId,
                            groupName: group.name
                        });
                    });
                    onlineMembers.push(uid);
                }

                // Send confirmation to sender immediately
                socket.emit('group-message-sent', {
                    ...formattedMessage,
                    conversationId: groupId,
                    groupId: groupId,
                    onlineMembers,
                    sentAt: nowTs.toISOString()
                });

                // Update conversations for all members immediately
                for (const participant of group.participants) {
                    const uid = participant.user?.toString();
                    if (!uid) continue;

                    const userSockets = activeUsers.get(uid);
                    if (!(userSockets instanceof Set) || userSockets.size === 0) continue;
                    userSockets.forEach(sid => {
                        io.to(sid).emit('conversation-updated', {
                            conversationId: groupId,
                            lastMessage: formattedMessage,
                            updatedAt: group.updatedAt,
                            groupId: groupId
                        });
                    });
                }

                // Persist message & group in parallel after real-time emit
                await Promise.all([
                    message.save(),
                    group.save(),
                ]);

                // Dispatch push notification to group members (except sender)
                try {
                    const recipientIds = group.participants
                        .map(p => p.user?.toString())
                        .filter(uid => uid && uid !== String(sender.id));

                    if (recipientIds.length > 0) {
                        const notificationService = require('../firebase/notificationService');
                        const senderDisplayName = fullName || sender.name || 'Someone';
                        const groupTitle = group.name ? `💬 ${group.name} (${senderDisplayName})` : `💬 ${senderDisplayName}`;
                        const previewText = text || (attachmentData
                            ? (attachmentData.type === 'image' ? '📷 Photo' : '📎 Attachment')
                            : 'New message');

                        notificationService.sendFcmToUsers({
                            userIds: recipientIds,
                            title: groupTitle,
                            body: previewText,
                            type: 'message',
                            data: {
                                type: 'message',
                                conversationId: groupId.toString(),
                                groupId: groupId.toString(),
                                messageId: message._id.toString(),
                                senderId: String(sender.id),
                                senderName: senderDisplayName,
                                groupName: group.name || '',
                                click_action: 'FLUTTER_NOTIFICATION_CLICK',
                            },
                        }).catch(pushErr => {
                            console.warn('[chat/push] group message push error:', pushErr.message);
                        });
                    }
                } catch (pushErr) {
                    console.warn('[chat/push] group message push dispatch failed:', pushErr.message);
                }

            } catch (err) {
                console.error('💥 send-group-message error:', err);
                socket.emit('error', {
                    type: 'GROUP_MESSAGE_SEND_FAILED',
                    message: 'Failed to send group message',
                    error: err.message,
                    clientId: data.clientId
                });
            }
        });

        // Group typing indicators
        socket.on('group-typing-start', async ({ groupId }) => {
            try {
                const group = await Conversation.findById(groupId).select('participants');
                if (!group || !Array.isArray(group.participants)) return;

                const senderId = socket.user.id;
                for (const participant of group.participants) {
                    const uid = participant.user?.toString();
                    if (!uid || uid === senderId) continue;

                    const memberSockets = activeUsers.get(uid);
                    if (!(memberSockets instanceof Set) || memberSockets.size === 0) continue;

                    memberSockets.forEach(sid => {
                        io.to(sid).emit('group-user-typing', {
                            fromUserId: senderId,
                            fromName: socket.user.fullName,
                            groupId
                        });
                    });
                }
            } catch (err) {
                console.error('💥 group-typing-start error:', err);
            }
        });

        socket.on('group-typing-stop', async ({ groupId }) => {
            try {
                const group = await Conversation.findById(groupId).select('participants');
                if (!group || !Array.isArray(group.participants)) return;

                const senderId = socket.user.id;
                for (const participant of group.participants) {
                    const uid = participant.user?.toString();
                    if (!uid || uid === senderId) continue;

                    const memberSockets = activeUsers.get(uid);
                    if (!(memberSockets instanceof Set) || memberSockets.size === 0) continue;

                    memberSockets.forEach(sid => {
                        io.to(sid).emit('group-user-stopped-typing', {
                            fromUserId: senderId,
                            groupId
                        });
                    });
                }
            } catch (err) {
                console.error('💥 group-typing-stop error:', err);
            }
        });

        // ==================== PING/PONG for Connection Health ====================

        let pingInterval;

        socket.on('ping', (data) => {
            socket.emit('pong', {
                timestamp: Date.now(),
                serverTime: new Date().toISOString(),
                data: data
            });
        });

        // Start periodic health check
        pingInterval = setInterval(() => {
            socket.emit('health-check', {
                timestamp: Date.now(),
                connectionId: socket.id,
                serverTime: new Date().toISOString()
            });
        }, 30000); // Every 30 seconds

        // ==================== DISCONNECT ====================

        socket.on('disconnect', async (reason) => {
            // Get userId from socketToUser map before anything else
            const userId = socketToUser.get(socket.id);
            const userName = userId ? (onlineUsers.get(userId)?.fullName || 'Unknown user') : 'Unknown user';

            logEntry.events.push({
                type: 'DISCONNECTED',
                timestamp: new Date(),
                reason,
                duration: Date.now() - new Date(logEntry.connectedAt).getTime(),
                userId: userId || null
            });

            // Clean up intervals
            if (pingInterval) clearInterval(pingInterval);

            // Remove from socketToUser map
            socketToUser.delete(socket.id);

            // Clear typing timeout
            const typingData = typingUsers.get(socket.id);
            if (typingData?.timeout) clearTimeout(typingData.timeout);
            typingUsers.delete(socket.id);

            // Always drop this socket from the persisted presence list,
            // otherwise socketIds accumulates dead entries over time.
            if (userId) {
                await User.findByIdAndUpdate(userId, {
                    $pull: { socketIds: { socketId: socket.id } }
                }).catch(console.error);
            }

            if (userId && activeUsers.has(userId)) {
                const userSockets = activeUsers.get(userId);
                userSockets.delete(socket.id);

                if (userSockets.size === 0) {
                    // User is completely offline
                    activeUsers.delete(userId);
                    onlineUsers.delete(userId);

                    await User.findByIdAndUpdate(userId, {
                        lastSeen: new Date(),
                        isOnline: false,
                        lastActive: new Date()
                    }).catch(console.error);

                    console.log(`👋 ${userName} is now offline`);

                    // Notify others
                    emitOnlineStatus(userId, false, io);
                } else {
                    console.log(`🔄 ${userName} still has ${userSockets.size} other connection(s)`);
                }
            }

            // Clean up logs after 5 minutes
            setTimeout(() => {
                connectionLogs.delete(socket.id);
            }, 300000);
        });

        // ==================== INITIALIZATION COMPLETE ====================

        socket.emit('connection-established', {
            socketId: socket.id,
            userId,
            userInfo: socket.user,
            serverTime: new Date().toISOString(),
            onlineUsersCount: onlineUsers.size,
            message: 'Successfully connected to chat server'
        });

        console.log(`🚀 ${fullName} chat initialization complete`);



    });

    return io;
};

// ==================== HELPER FUNCTIONS ====================

async function validateCommunication(senderId, receiverId) {
    try {
        const cacheKey = `${senderId}:${receiverId}`;
        const cached = validationCache.get(cacheKey);
        if (cached && Date.now() - cached.ts < 60000) {
            return cached.allowed;
        }

        const [sender, receiver] = await Promise.all([
            User.findById(senderId).select('role department status'),
            User.findById(receiverId).select('role department status')
        ]);

        if (!sender || !receiver) {
            console.log(`❌ Validation failed: User not found`, { senderId, receiverId });
            return false;
        }

        // Check if both users are active
        if (sender.status !== 'active' || receiver.status !== 'active') {
            console.log(`❌ Validation failed: User not active`, {
                senderStatus: sender.status,
                receiverStatus: receiver.status
            });
            return false;
        }

        validationCache.set(cacheKey, { ts: Date.now(), allowed: true });
        if (validationCache.size > 2000) {
            const firstKey = validationCache.keys().next().value;
            if (firstKey) validationCache.delete(firstKey);
        }

        const roles = [sender.role, receiver.role];

        // All roles can communicate with each other in 1:1 chat
        const allowedRoles = ['hr', 'hr_admin', 'manager', 'employee', 'admin', 'super_admin'];

        const canCommunicate = allowedRoles.includes(sender.role) && allowedRoles.includes(receiver.role);

        console.log(`🔍 Communication validation: ${senderId} → ${receiverId}`, {
            canCommunicate,
            senderRole: sender.role,
            receiverRole: receiver.role
        });

        return canCommunicate;
    } catch (err) {
        console.error('❌ Validation error:', err);
        return false;
    }
}


async function deliverPendingMessages(userId, io) {
    try {
        // Direct messages sent to this user that were never delivered
        const pending = await Message.find({ to: userId, deliveredAt: null })
            .select('_id sender conversationId')
            .lean();

        if (!pending.length) return;

        const deliveredAt = new Date();

        await Message.updateMany(
            { _id: { $in: pending.map(m => m._id) }, deliveredAt: null },
            { $set: { deliveredAt } }
        );

        // Tell each sender (all their open sockets) that it was delivered
        pending.forEach(m => {
            const senderSockets = activeUsers.get(m.sender.toString());
            if (!senderSockets?.size) return;

            senderSockets.forEach(sid => {
                io.to(sid).emit('message-delivered', {
                    messageId: m._id.toString(),
                    deliveredAt: deliveredAt.toISOString(),
                    conversationId: m.conversationId.toString(),
                    recipientOnline: true
                });
            });
        });

        console.log(`📬 Delivered ${pending.length} pending message(s) to ${userId}`);
    } catch (err) {
        console.error('❌ deliverPendingMessages error:', err);
    }
}

function formatMessage(message, sender = null) {
    const msgObj = message.toObject ? message.toObject() : message;

    return {
        _id: msgObj._id.toString(),
        id: msgObj._id.toString(),
        text: msgObj.text || '',
        from: msgObj.sender?.toString() || msgObj.from?.toString(),
        to: msgObj.to?.toString(),
        fromRole: msgObj.senderRole || (sender ? sender.role : ''),
        senderId: msgObj.sender?.toString() || msgObj.from?.toString(),
        senderName: msgObj.senderName || (sender ? sender.fullName : ''),
        senderRole: msgObj.senderRole || (sender ? sender.role : ''),
        senderAvatar: msgObj.senderAvatar || (sender ? sender.avatar : ''),
        timestamp: msgObj.timestamp ? new Date(msgObj.timestamp).toISOString() : new Date().toISOString(),
        deliveredAt: msgObj.deliveredAt ? new Date(msgObj.deliveredAt).toISOString() : null,
        readAt: msgObj.readAt ? new Date(msgObj.readAt).toISOString() : null,
        readBy: msgObj.readBy || [],
        messageType: msgObj.messageType || 'text',
        conversationId: msgObj.conversationId?.toString(),
        attachment: msgObj.attachment || null,
        metadata: msgObj.metadata || {},
        clientId: msgObj.metadata?.clientId || null,  // <-- ADD THIS LINE
    };
}

function formatConversation(conversation, userId) {
    const convObj = conversation.toObject ? conversation.toObject() : conversation;

    const otherParticipant = convObj.participants?.find(p => p.user.toString() !== userId);
    const otherUser = otherParticipant?.user;

    const lm = convObj.lastMessage;
    const lmSender = lm?.senderId?._id || lm?.senderId;
    const readBy = lm?.readBy;
    const isRead = Array.isArray(readBy)
        ? readBy.some((id) => String(id) === String(userId))
        : String(readBy || '') === String(userId);
    const hasUnreadFromOther =
        lm && lmSender && String(lmSender) !== String(userId) && !isRead;

    return {
        id: convObj._id.toString(),
        name: convObj.name,
        type: convObj.type,
        avatar: convObj.avatar,
        lastMessage: convObj.lastMessage || null,
        messageCount: convObj.messageCount || 0,
        unreadCount: hasUnreadFromOther ? Math.max(Number(convObj.unreadCount || 0), 1) : 0,
        updatedAt: convObj.updatedAt ? new Date(convObj.updatedAt).toISOString() : new Date().toISOString(),
        createdAt: convObj.createdAt ? new Date(convObj.createdAt).toISOString() : new Date().toISOString(),
        participants: convObj.participants || [],
        otherParticipant: otherParticipant,
        otherUserId: otherUser,
        isOtherUserOnline: otherUser ? activeUsers.has(otherUser.toString()) : false
    };
}

// In your Socket.IO server code:
async function loadUserConversations(userId, socket) {
    try {
        console.log(`📂 Loading conversations for user: ${userId}`);

        const conversations = await Conversation.find({
            'participants.user': userId,
            type: 'direct'
        })
            .sort({ updatedAt: -1 })
            .limit(50)
            .populate('participants.user', 'firstName lastName email role profilePicture isOnline lastSeen')
            .lean();

        console.log(`📂 Found ${conversations.length} conversations for ${userId}`);

        const formattedConversations = conversations.map(conv =>
            formatConversation(conv, userId)
        );

        // FIXED: Send as object with conversations array
        socket.emit('conversations-loaded', {
            success: true,
            conversations: formattedConversations,
            count: formattedConversations.length,
            timestamp: new Date().toISOString()
        });

    } catch (err) {
        console.error('💥 Error loading conversations:', err);
        socket.emit('error', {
            type: 'LOAD_CONVERSATIONS_FAILED',
            message: 'Failed to load conversations',
            error: err.message
        });
    }
}

function emitOnlineStatus(userId, isOnline, io) {
    const user = onlineUsers.get(userId);
    if (!user && isOnline) return;

    const statusEvent = isOnline ? 'user-online' : 'user-offline';
    const statusData = {
        userId,
        isOnline,
        timestamp: new Date().toISOString(),
        userInfo: user ? {
            name: user.fullName,
            role: user.role,
            avatar: user.avatar,
            department: user.department
        } : null
    };

    console.log(`📢 Emitting ${statusEvent} for user ${userId}`);

    // Notify all users who have conversations with this user
    Conversation.find({
        'participants.user': userId,
        type: 'direct'
    })
        .then(conversations => {
            conversations.forEach(conv => {
                const otherParticipant = conv.participants.find(p => p.user.toString() !== userId);
                if (otherParticipant) {
                    const recipientSockets = activeUsers.get(otherParticipant.user.toString());
                    if (recipientSockets) {
                        recipientSockets.forEach(sid => {
                            io.to(sid).emit(statusEvent, statusData);
                        });
                    }
                }
            });
        })
        .catch(err => {
            console.error('❌ Error emitting online status:', err);
        });
}

// Debug function to get connection statistics
function getConnectionStats() {
    return {
        totalConnections: ioInstance ? ioInstance.sockets.sockets.size : 0,
        activeUsers: activeUsers.size,
        onlineUsers: onlineUsers.size,
        connectionLogs: connectionLogs.size,
        userConnectionHistory: userConnectionHistory.size,
        timestamp: new Date().toISOString()
    };
}

// Function to debug specific user connection
function debugUserConnection(userId) {
    const sockets = activeUsers.get(userId);
    const userInfo = onlineUsers.get(userId);
    const history = userConnectionHistory.get(userId) || [];

    return {
        userId,
        isOnline: !!sockets,
        socketIds: sockets ? Array.from(sockets) : [],
        userInfo,
        connectionHistory: history.slice(-10), // Last 10 connections
        currentConnections: sockets?.size || 0
    };
}

module.exports = {
    initChat,
    getIo: () => ioInstance,
    getOnlineUsers: () => Array.from(onlineUsers.values()),
    getConnectionStats,
    debugUserConnection,
    isUserOnline: (userId) => activeUsers.has(userId),
    getUserSockets: (userId) => activeUsers.get(userId)
};