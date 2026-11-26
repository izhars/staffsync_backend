const mongoose = require('mongoose');
const projectRoleSchema = new mongoose.Schema({
    organization: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Organization',
        index: true,
    },
    name: {
        type: String,
        required: [true, 'Role name is required'],
        trim: true
    },
    code: {
        type: String,
        required: true,
        uppercase: true
    },
    description: String,
    level: {
        type: Number,
        min: 1,
        max: 10,
        default: 5
    },
    reportsTo: {
        type: String,
        trim: true,
        default: 'Project Manager'
    },
    permissions: {
        canCreateTasks: { type: Boolean, default: false },
        canAssignTasks: { type: Boolean, default: false },
        canApproveTasks: { type: Boolean, default: false },
        canViewBudget: { type: Boolean, default: false },
        canEditBudget: { type: Boolean, default: false },
        canManageTeam: { type: Boolean, default: false },
        canUploadDocuments: { type: Boolean, default: false },
        canEditProject: { type: Boolean, default: false },
        canViewReports: { type: Boolean, default: true },
        canExportReports: { type: Boolean, default: false },
        canSubmitReports: { type: Boolean, default: true }
    },
    defaultResponsibilities: [{
        title: String,
        description: String,
        category: String
    }],
    isSystemRole: {
        type: Boolean,
        default: false
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
    },
    isActive: {
        type: Boolean,
        default: true
    }
}, {
    timestamps: true
});

projectRoleSchema.index({ organization: 1, name: 1 }, { unique: true });
projectRoleSchema.index({ organization: 1, code: 1 }, { unique: true });
projectRoleSchema.index({ level: 1 });
projectRoleSchema.index({ isActive: 1 });

module.exports = mongoose.model('ProjectRole', projectRoleSchema);