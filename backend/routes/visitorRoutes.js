const express = require('express');
const router = express.Router();

const {
  getVisitors,
  addVisitor,
  updateVisitor,
  deleteVisitor,
  verifyPasscode,
  exportVisitorsCSV,
  addBlocklist,
  getBlocklist,
  removeBlocklist
} = require('../controllers/visitorController');
const { protectRoute, authorizeVisitorAccess, restrictToRoles } = require('../middleware/authMiddleware');
const { passcodeLimiter } = require('../middleware/visitorLimiter');
const { getLockdown, setLockdown } = require('../controllers/settingController');

router.route('/system/lockdown')
  .get(protectRoute, restrictToRoles('admin', 'security'), getLockdown)
  .post(protectRoute, restrictToRoles('admin'), setLockdown);

router.route('/')
  .get(protectRoute, authorizeVisitorAccess, getVisitors)
  .post(protectRoute, authorizeVisitorAccess, addVisitor);

router.get('/export', protectRoute, restrictToRoles('admin'), exportVisitorsCSV);


router.route('/blocklist')
  .get(protectRoute, restrictToRoles('admin'), getBlocklist)
  .post(protectRoute, restrictToRoles('admin'), addBlocklist);

router.route('/blocklist/:mobile')
  .delete(protectRoute, restrictToRoles('admin'), removeBlocklist);

router.post('/verify', protectRoute, restrictToRoles('admin', 'security'), passcodeLimiter, verifyPasscode);

router.route('/:id')
  .put(protectRoute, authorizeVisitorAccess, updateVisitor)
  .delete(protectRoute, restrictToRoles('admin', 'resident'), authorizeVisitorAccess, deleteVisitor);

module.exports = router;
