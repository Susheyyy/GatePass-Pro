const SystemSetting = require('../models/SystemSetting');

async function lockdownEnabled() {
  const setting = await SystemSetting.findOne({ key: 'lockdown' });
  if (!setting) return false;
  if (typeof setting.value !== 'boolean') throw new Error('Invalid lockdown configuration');
  return setting.value;
}

const getLockdown = async (req, res) => {
  try { res.json({ lockdown: await lockdownEnabled() }); }
  catch { res.status(503).json({ message: 'Unable to read gate restrictions' }); }
};

const setLockdown = async (req, res) => {
  if (typeof req.body.lockdown !== 'boolean') return res.status(400).json({ message: 'lockdown must be true or false' });
  try {
    const update = { $set: { value: req.body.lockdown } };
    try { await SystemSetting.updateOne({ key: 'lockdown' }, update, { upsert: true, runValidators: true }); }
    catch (error) {
      if (error.code !== 11000) throw error;
      await SystemSetting.updateOne({ key: 'lockdown' }, update, { runValidators: true });
    }
    for (const room of ['room_admins', 'room_security']) req.io?.to(room).emit('lockdown_changed', { lockdown: req.body.lockdown });
    res.json({ lockdown: req.body.lockdown });
  } catch { res.status(503).json({ message: 'Unable to update gate restrictions' }); }
};

module.exports = { lockdownEnabled, getLockdown, setLockdown };
