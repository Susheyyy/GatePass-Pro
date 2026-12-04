import axios from 'axios';
import { apiStorage, isDemoSession } from './demo.js';
import { apiEndpoint } from './apiConfig.js';
import { fetchCollection } from './pagination.js';

const API_BASE_URL = apiEndpoint('residents');

axios.interceptors.request.use((config) => {
  config.gatepassToken = sessionStorage.getItem('gatepass_token');
  if (isDemoSession()) {

    config.adapter = async () => { throw Object.assign(new Error('Demo simulation'), { config }); };
    return config;
  }
  const token = sessionStorage.getItem('gatepass_token');
  config.timeout = config.timeout || 15000;
  if (token && token.split('.').length === 3) {
    config.headers['Authorization'] = `Bearer ${token}`;
  }
  return config;
}, (error) => {
  throw error;
}, { synchronous: true });

function sessionChanged(config) {
  return config && Object.hasOwn(config, 'gatepassToken') && config.gatepassToken !== sessionStorage.getItem('gatepass_token');
}

function staleResponse() {
  return Object.assign(new Error('Session changed while the request was running. Please retry.'), { code: 'ERR_SESSION_CHANGED' });
}

axios.interceptors.response.use(response => {
  if (sessionChanged(response.config)) throw staleResponse();
  return response;
}, error => Promise.reject(sessionChanged(error.config) ? staleResponse() : error));

function requireDemoFallback(error) {
  // A response from an old account must never enter a new demo's simulator,
  // clear a newer token, or populate another account's cached identity.
  if (error.code === 'ERR_SESSION_CHANGED') throw error;
  if (isDemoSession()) return;
  if (error.response?.status === 401) {
    sessionStorage.removeItem('gatepass_token');
    sessionStorage.removeItem('gatepass_user');
    window.dispatchEvent(new Event('gatepass_session_expired'));
  }
  const message = error.response?.data?.message || 'Unable to reach GatePass Pro. No local changes were saved. Please retry when connected.';
  window.dispatchEvent(new CustomEvent('gatepass_api_error', { detail: message }));
  throw new Error(message, { cause: error });
}

export const getUserFromToken = () => {
  const token = sessionStorage.getItem('gatepass_token');
  if (!token || token === 'true') return null;
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (!['admin', 'security', 'resident'].includes(payload.role)) return null;
    if (isDemoSession()) return payload.demo === true ? payload : null;
    if (token.split('.').length !== 3 || payload.demo || !Number.isFinite(payload.exp) || payload.exp * 1000 <= Date.now()) return null;
    const cached = JSON.parse(sessionStorage.getItem('gatepass_user') || 'null');
    return cached?.token === token ? { ...payload, ...cached.user } : payload;
  } catch (e) {
    return null;
  }
};

export const getUserInfo = () => {
  const user = getUserFromToken();
  return {
    role: user?.role || '',
    email: user?.email || '',
    residentId: user?.residentId || '',
    flatNo: user?.flatNo || ''
  };
};

const DEFAULT_RESIDENTS = [];

const getLocalResidents = () => {
  const local = apiStorage.getItem('gatepass_residents');
  if (!local) {
    apiStorage.setItem('gatepass_residents', JSON.stringify(DEFAULT_RESIDENTS));
    return DEFAULT_RESIDENTS;
  }
  return JSON.parse(local);
};

const saveLocalResidents = (residents) => {
  apiStorage.setItem('gatepass_residents', JSON.stringify(residents));
};

const addLocalNotification = (notification) => {
  const list = JSON.parse(apiStorage.getItem('gatepass_notifications') || '[]');
  const newNotif = {
    ...notification,
    _id: 'mock-notif-' + Math.random().toString(36).substr(2, 9),
    isRead: false,
    createdAt: new Date().toISOString()
  };
  list.push(newNotif);
  apiStorage.setItem('gatepass_notifications', JSON.stringify(list));
  window.dispatchEvent(new Event('mock_notification_sent'));
  return newNotif;
};

export const residentApi = {
  me: async () => {
    const token = sessionStorage.getItem('gatepass_token');
    try {
      const response = await axios.get(`${API_BASE_URL}/me`);
      if (token !== sessionStorage.getItem('gatepass_token')) throw staleResponse();
      sessionStorage.setItem('gatepass_user', JSON.stringify({ token, user: response.data }));
      return response.data;
    } catch (error) { requireDemoFallback(error); throw error; }
  },
  logout: async () => {
    try { await axios.post(`${API_BASE_URL}/logout`, {}); }
    catch (error) { requireDemoFallback(error); throw error; }
  },
  getHosts: async (flatNo) => {
    try { return (await axios.get(`${API_BASE_URL}/hosts`, { params: { flatNo } })).data; }
    catch (error) { requireDemoFallback(error); return getLocalResidents().filter(r => r.flatNo === flatNo && r.status === 'Approved'); }
  },
  getHouseholdStats: async () => {
    try { return (await axios.get(`${API_BASE_URL}/household-stats`)).data; }
    catch (error) {
      requireDemoFallback(error);
      const residents = getLocalResidents();
      const units = new Map();
      residents.filter(r => r.status === 'Approved').forEach(r => units.set(r.flatNo, Math.max(units.get(r.flatNo) || 0, Number(r.members) || 1)));
      return { totalResidents: residents.length, occupiedUnits: units.size, totalMembers: [...units.values()].reduce((a, b) => a + b, 0) };
    }
  },
  requestActivation: async (email) => {
    try {
      const response = await axios.post(`${API_BASE_URL}/request-activation`, { email });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      throw new Error('Activation is not needed in demo mode. Choose a demo role to explore.', { cause: error });
    }
  },
  activate: async (email, otp, password) => {
    try {
      const response = await axios.post(`${API_BASE_URL}/activate`, { email, otp, password });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      throw new Error('Activation is not needed in demo mode. Choose a demo role to explore.', { cause: error });
    }
  },
  getVehicleDirectory: async () => {
    try {
      const response = await axios.get(`${API_BASE_URL}/vehicle-directory`);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      return getLocalResidents().filter(r => r.status === 'Approved').map(({ _id, name, flatNo, vehicles, mobile }) => ({ _id, name, flatNo, vehicles, mobile }));
    }
  },
  login: async (email, password) => {
    try {
      const response = await axios.post(`${API_BASE_URL}/login`, { email, password });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      if (email.trim().toLowerCase() === 'admin@gatepass.com') {
        const storedAdminPass = apiStorage.getItem('gatepass_admin_password') || 'admin123';
        if (password === storedAdminPass) {
          const payload = btoa(JSON.stringify({ role: 'admin', email: 'admin@gatepass.com' }));
          return {
            role: 'admin',
            email: 'admin@gatepass.com',
            token: `mock-admin-token.${payload}`
          };
        }
      }
      if (email.trim().toLowerCase() === 'security@gatepass.com') {
        const storedSecurityPass = apiStorage.getItem('gatepass_security_password') || 'security123';
        if (password === storedSecurityPass) {
          const payload = btoa(JSON.stringify({ role: 'security', email: 'security@gatepass.com' }));
          return {
            role: 'security',
            email: 'security@gatepass.com',
            token: `mock-security-token.${payload}`
          };
        }
      }
      const list = getLocalResidents();
      const matched = list.find(r => {
        const firstName = r.name.trim().split(' ')[0].toLowerCase();
        const flatClean = r.flatNo.toLowerCase().replace(/[^a-z0-9]/g, '');
        const expectedEmail = `${firstName}.${flatClean}@gatepass.com`;
        return email.trim().toLowerCase() === expectedEmail || r.email.toLowerCase() === email.trim().toLowerCase();
      });
      if (matched && matched.password === password) {
        const responseObj = { ...matched };
        delete responseObj.password;
        const payload = btoa(JSON.stringify({ role: 'resident', email: responseObj.email, residentId: responseObj._id, flatNo: responseObj.flatNo }));
        return {
          role: 'resident',
          resident: responseObj,
          token: `mock-resident-token.${payload}`
        };
      }
      throw new Error('Access Denied. Check email or password.');
    }
  },

  bulkCreate: async (residents) => {
    try {
      const response = await axios.post(`${API_BASE_URL}/bulk`, { residents });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      console.warn('Backend offline, saving bulk to LocalStorage:', error.message);
      const list = getLocalResidents();
      const created = [];
      const errors = [];
      for (const r of residents) {
        const existingGmail = list.find(res => res.gmail.toLowerCase() === r.gmail.trim().toLowerCase());
        if (existingGmail) {
          errors.push(`Flat ${r.flatNo}: Gmail ${r.gmail} already exists`);
          continue;
        }
        const existingFlat = list.find(res => res.flatNo.toLowerCase() === r.flatNo.trim().toLowerCase());
        if (existingFlat) {
          errors.push(`Flat ${r.flatNo}: Flat already registered`);
          continue;
        }
        const firstName = r.name.trim().split(' ')[0].toLowerCase();
        const flatClean = r.flatNo.toLowerCase().replace(/[^a-z0-9]/g, '');
        let generatedEmail = `${firstName}.${flatClean}@gatepass.com`;
        let emailExists = list.find(res => res.email.toLowerCase() === generatedEmail.toLowerCase());
        let counter = 1;
        while (emailExists) {
          generatedEmail = `${firstName}.${flatClean}${counter}@gatepass.com`;
          emailExists = list.find(res => res.email.toLowerCase() === generatedEmail.toLowerCase());
          counter++;
        }
        const generatedOtp = Math.floor(100000 + Math.random() * 900000).toString();
        const newRes = {
          ...r,
          email: generatedEmail,
          status: 'Approved',
          otp: generatedOtp,
          password: 'resident123',
          isFirstLogin: true,
          communityId: Math.floor(10000 + Math.random() * 90000).toString(),
          bio: 'Resident of GatePass Pro Community.',
          location: 'GatePass Residency',
          address: `Flat ${r.flatNo}, GatePass Residency`,
          vehicles: [],
          _id: 'mock-' + Math.random().toString(36).substr(2, 9),
          createdAt: new Date().toISOString()
        };
        list.push(newRes);
        created.push(newRes);
      }
      saveLocalResidents(list);
      if (errors.length > 0 && created.length === 0) {
        throw new Error(errors.join('; '));
      }
      return {
        message: `Successfully imported ${created.length} residents.`,
        createdCount: created.length,
        errors: errors.length > 0 ? errors : undefined
      };
    }
  },

  getAll: async (searchQuery = '') => {
    try {
      return await fetchCollection(axios, API_BASE_URL, 'residents', { search: searchQuery });
    } catch (error) {
      requireDemoFallback(error);
      let list = getLocalResidents();
      if (searchQuery) {
        const regex = new RegExp(searchQuery, 'i');
        list = list.filter(r => regex.test(r.name) || regex.test(r.flatNo));
      }
      return list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }
  },

  getById: async (id) => {
    try {
      const response = await axios.get(`${API_BASE_URL}/${id}`);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      const list = getLocalResidents();
      const matched = list.find(r => r._id === id);
      if (matched) {
        return matched;
      }
      throw new Error('Resident not found in local storage');
    }
  },

  create: async (residentData) => {
    try {
      const path = residentData.isResidentAdding ? '/household-members' : getUserInfo().role === 'admin' ? '/admin-create' : '';
      const response = await axios.post(`${API_BASE_URL}${path}`, residentData);
      const created = response.data;
      return created;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      const list = getLocalResidents();
      const existingGmail = list.find(r => r.gmail.toLowerCase() === residentData.gmail.trim().toLowerCase());
      if (existingGmail) {
        throw new Error('A resident with this Gmail address already exists');
      }
      if (!residentData.isSelfRegistration && !residentData.isResidentAdding) {
        const existingFlat = list.find(r => r.flatNo.toLowerCase() === residentData.flatNo.trim().toLowerCase());
        if (existingFlat) {
          throw new Error('A resident is already registered for this flat. Additional residents must register themselves or be added by the flat owner.');
        }
      }
      const firstName = residentData.name.trim().split(' ')[0].toLowerCase();
      const flatClean = residentData.flatNo.toLowerCase().replace(/[^a-z0-9]/g, '');
      let generatedEmail = `${firstName}.${flatClean}@gatepass.com`;
      let emailExists = list.find(r => r.email.toLowerCase() === generatedEmail.toLowerCase());
      let counter = 1;
      while (emailExists) {
        generatedEmail = `${firstName}.${flatClean}${counter}@gatepass.com`;
        emailExists = list.find(r => r.email.toLowerCase() === generatedEmail.toLowerCase());
        counter++;
      }
      const generatedOtp = Math.floor(100000 + Math.random() * 900000).toString();

      const newResident = {
        ...residentData,
        email: generatedEmail,
        status: residentData.isResidentAdding ? 'Approved' : 'Pending',
        otp: generatedOtp,
        password: 'resident123',
        isFirstLogin: true,
        communityId: Math.floor(10000 + Math.random() * 90000).toString(),
        bio: 'Resident of GatePass Pro Community.',
        location: 'GatePass Residency',
        address: `Flat ${residentData.flatNo}, GatePass Residency`,
        vehicles: residentData.vehicles || [],
        _id: 'mock-' + Math.random().toString(36).substr(2, 9),
        createdAt: new Date().toISOString()
      };

      list.push(newResident);
      saveLocalResidents(list);
      const responseObj = { ...newResident };
      delete responseObj.otp;
      delete responseObj.password;
      return responseObj;
    }
  },

  update: async (id, residentData) => {
    try {
      const response = await axios.put(`${API_BASE_URL}/${id}`, residentData);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      const list = getLocalResidents();
      const index = list.findIndex(r => r._id === id);
      if (index !== -1) {
        if (residentData.gmail) {
          const formattedGmail = residentData.gmail.trim().toLowerCase();
          if (formattedGmail !== list[index].gmail.trim().toLowerCase()) {
            const existingGmail = list.find(r => r.gmail.toLowerCase() === formattedGmail);
            if (existingGmail) {
              throw new Error('A resident with this Gmail address already exists');
            }
          }
        }
        if (residentData.currentPassword && residentData.newPassword) {
          if (list[index].password !== residentData.currentPassword) {
            throw new Error('Incorrect current password');
          }
          list[index].password = residentData.newPassword;
          list[index].isFirstLogin = false;
        } else if (residentData.password && residentData.otp) {
          if (list[index].otp !== residentData.otp) {
            throw new Error('Invalid verification OTP');
          }
          list[index].password = residentData.password;
          list[index].isFirstLogin = false;
          list[index].otp = '';
        } else {
          if (residentData.distressStatus) {
            list[index].distressStatus = residentData.distressStatus;
            if (residentData.distressStatus === 'Resolved' || residentData.distressStatus === 'Dismissed') {
              addLocalNotification({
                recipient: list[index].flatNo,
                title: `Distress Alert ${residentData.distressStatus}`,
                message: `Your distress alert has been marked as ${residentData.distressStatus.toLowerCase()} by the administrator.`,
                type: 'distress_reply'
              });
            }
          }
          if (residentData.clearDistress) {
            list[index].distressMessages = [];
            list[index].distressStatus = 'None';
          }
          if (residentData.distressMessage) {
            if (!list[index].distressMessages) {
              list[index].distressMessages = [];
            }
            const msgSender = residentData.sender || 'resident';
            list[index].distressMessages.push({
              message: residentData.distressMessage,
              sender: msgSender,
              createdAt: new Date().toISOString(),
              _id: 'msg-' + Math.random().toString(36).substr(2, 9)
            });
            if (msgSender !== 'admin') {
              list[index].distressStatus = 'Active';
            }
            addLocalNotification({
              recipient: msgSender === 'admin' ? list[index].flatNo : 'admin',
              title: msgSender === 'admin' ? 'New Distress Response' : 'Distress Alert Received',
              message: msgSender === 'admin' ? `Admin replied: "${residentData.distressMessage}"` : `${list[index].name} (Flat ${list[index].flatNo}) distress: "${residentData.distressMessage}"`,
              type: 'distress_reply'
            });
          }
          list[index] = { ...list[index], ...residentData };
        }
        saveLocalResidents(list);
        const responseObj = { ...list[index] };
        delete responseObj.otp;
        delete responseObj.password;
        return responseObj;
      }
      throw new Error('Resident not found in local storage');
    }
  },

  delete: async (id) => {
    try {
      const response = await axios.delete(`${API_BASE_URL}/${id}`);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      const list = getLocalResidents();
      const filtered = list.filter(r => r._id !== id);
      saveLocalResidents(filtered);
      return { message: 'Resident removed successfully from local storage' };
    }
  },

  resendOtp: async (id) => {
    try {
      const response = await axios.post(`${API_BASE_URL}/${id}/resend-otp`);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      const list = getLocalResidents();
      const index = list.findIndex(r => r._id === id);
      if (index !== -1) {
        const generatedOtp = Math.floor(100000 + Math.random() * 900000).toString();
        list[index].otp = generatedOtp;
        saveLocalResidents(list);
        return { message: 'New OTP sent successfully' };
      }
      throw new Error('Resident not found in local storage');
    }
  },

  forgotPassword: async (email) => {
    try {
      const response = await axios.post(`${API_BASE_URL}/forgot-password`, { email });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      const list = getLocalResidents();
      const matched = list.find(r => r.email.toLowerCase() === email.trim().toLowerCase() || r.gmail.toLowerCase() === email.trim().toLowerCase());
      if (matched) {
        const generatedOtp = Math.floor(100000 + Math.random() * 900000).toString();
        matched.otp = generatedOtp;
        saveLocalResidents(list);
        return { message: 'Verification OTP sent to your registered Gmail address' };
      }
      throw new Error('Resident not found with this email');
    }
  },

  resetForgotPassword: async (email, otp, password) => {
    try {
      const response = await axios.post(`${API_BASE_URL}/reset-password`, { email, otp, password });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      const list = getLocalResidents();
      const matched = list.find(r => r.email.toLowerCase() === email.trim().toLowerCase() || r.gmail.toLowerCase() === email.trim().toLowerCase());
      if (matched) {
        if (matched.otp !== otp.trim()) {
          throw new Error('Invalid verification OTP');
        }
        matched.password = password;
        matched.isFirstLogin = false;
        matched.otp = '';
        saveLocalResidents(list);
        return matched;
      }
      throw new Error('Resident not found');
    }
  },

  changeSystemPassword: async (currentPassword, newPassword) => {
    try {
      const response = await axios.put(`${API_BASE_URL}/system/change-password`, { currentPassword, newPassword });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      const { role } = getUserInfo();
      if (role === 'admin') {
        const currentAdminPass = apiStorage.getItem('gatepass_admin_password') || 'admin123';
        if (currentPassword !== currentAdminPass) {
          throw new Error('Incorrect current password.');
        }
        apiStorage.setItem('gatepass_admin_password', newPassword);
      } else if (role === 'security') {
        const currentSecurityPass = apiStorage.getItem('gatepass_security_password') || 'security123';
        if (currentPassword !== currentSecurityPass) {
          throw new Error('Incorrect current password.');
        }
        apiStorage.setItem('gatepass_security_password', newPassword);
      }
      return { message: 'Password updated locally in offline mode' };
    }
  },

  getSystemProfile: async (role) => {
    try {
      const response = await axios.get(`${API_BASE_URL}/system/profile`, { params: { role } });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      return role === 'admin' ? {
        name: 'System Administrator',
        email: 'admin@gatepass.com',
        role: 'Admin',
        mobile: 'N/A',
        communityId: 'ADMIN',
        bio: 'Main system administrator for GatePass Pro security controls.',
        location: 'Central Security Tower',
        address: 'Gate Control Room'
      } : {
        name: 'Security Desk Officer',
        email: 'security@gatepass.com',
        role: 'Security',
        mobile: 'N/A',
        communityId: 'SECURITY',
        bio: 'Gate supervisor for community guest validation and check-ins.',
        location: 'Main Entry Gate 1',
        address: 'Security Cabin'
      };
    }
  },

  updateSystemProfile: async (profileData) => {
    try {
      const response = await axios.put(`${API_BASE_URL}/system/profile`, profileData);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      return profileData;
    }
  }
};

const VISITOR_API_BASE_URL = apiEndpoint('visitors');

const getLocalVisitors = () => {
  const local = apiStorage.getItem('gatepass_visitors');
  if (!local) return [];
  return JSON.parse(local);
};

const saveLocalVisitors = (visitors) => {
  apiStorage.setItem('gatepass_visitors', JSON.stringify(visitors));
};

export const visitorApi = {
  getAll: async (params = {}) => {
    try {
      return await fetchCollection(axios, VISITOR_API_BASE_URL, 'visitors', params);
    } catch (error) {
      requireDemoFallback(error);
      console.warn('Backend offline, using LocalStorage fallback for visitors:', error.message);
      let list = getLocalVisitors();
      if (params.flatNo) {
        list = list.filter(v => v.flatNo === params.flatNo);
      }
      if (params.search) {
        const searchRegex = new RegExp(params.search, 'i');
        list = list.filter(v => 
          searchRegex.test(v.name) || 
          searchRegex.test(v.type) || 
          (v.purpose && searchRegex.test(v.purpose)) || 
          (v.vehicleNumber && searchRegex.test(v.vehicleNumber)) || 
          (v.passcode && searchRegex.test(v.passcode))
        );
      }
      return list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }
  },
  create: async (visitorData) => {
    try {
      const response = await axios.post(VISITOR_API_BASE_URL, visitorData);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      console.warn('Backend offline, saving visitor to LocalStorage:', error.message);
      const list = getLocalVisitors();
      const newVisitor = {
        ...visitorData,
        passcode: Math.floor(100000 + Math.random() * 900000).toString(),
        status: visitorData.status || 'Pending',
        _id: 'mock-visitor-' + Math.random().toString(36).substr(2, 9),
        createdAt: new Date().toISOString()
      };
      list.push(newVisitor);
      saveLocalVisitors(list);
      return newVisitor;
    }
  },
  update: async (id, visitorData) => {
    try {
      const response = await axios.put(`${VISITOR_API_BASE_URL}/${id}`, visitorData);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      console.warn('Backend offline, updating visitor in LocalStorage:', error.message);
      const list = getLocalVisitors();
      const index = list.findIndex(v => v._id === id);
      if (index !== -1) {
        const updated = { ...list[index], ...visitorData };
        if (visitorData.status === 'Checked In') {
          updated.checkedInAt = new Date().toISOString();
          addLocalNotification({
            recipient: updated.flatNo,
            title: 'Visitor Checked In',
            message: `${updated.name} (${updated.type}) has checked in to your flat.`,
            type: 'visitor_checkin'
          });
        } else if (visitorData.status === 'Checked Out') {
          updated.checkedOutAt = new Date().toISOString();
          addLocalNotification({
            recipient: updated.flatNo,
            title: 'Visitor Checked Out',
            message: `${updated.name} (${updated.type}) has checked out from your flat.`,
            type: 'visitor_checkout'
          });
        }
        list[index] = updated;
        saveLocalVisitors(list);
        return list[index];
      }
      throw new Error('Visitor not found in local storage');
    }
  },
  verifyPasscode: async ({ flatNo, passcode }) => {
    try {
      const response = await axios.post(`${VISITOR_API_BASE_URL}/verify`, { flatNo, passcode });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      console.warn('Backend offline, verifying passcode in LocalStorage:', error.message);
      if (apiStorage.getItem('gatepass_lockdown_offline') === 'true') throw new Error('Visitor entry is suspended during lockdown');

      const flatKey = flatNo.trim().toUpperCase();
      const localLockouts = JSON.parse(apiStorage.getItem('gatepass_flat_lockouts') || '{}');
      const attempts = localLockouts[flatKey] || { count: 0, lockUntil: null };

      if (attempts.lockUntil && new Date(attempts.lockUntil) > new Date()) {
        const remainingTime = Math.ceil((new Date(attempts.lockUntil) - new Date()) / 1000 / 60);
        throw new Error(`Flat ${flatNo} is locked out. Try again in ${remainingTime} minutes.`);
      }

      const list = getLocalVisitors();
      const visitorIndex = list.findIndex(v => v.flatNo.toUpperCase().trim() === flatKey && v.passcode === passcode.trim());

      if (visitorIndex === -1) {
        attempts.count += 1;
        if (attempts.count >= 3) {
          attempts.lockUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
          localLockouts[flatKey] = attempts;
          apiStorage.setItem('gatepass_flat_lockouts', JSON.stringify(localLockouts));
          throw new Error(`Too many invalid attempts. Flat ${flatNo} is locked out for 15 minutes.`);
        }
        localLockouts[flatKey] = attempts;
        apiStorage.setItem('gatepass_flat_lockouts', JSON.stringify(localLockouts));
        throw new Error(`Invalid passcode. Attempts remaining for flat: ${3 - attempts.count}`);
      }

      if (attempts.lockUntil && new Date(attempts.lockUntil) <= new Date()) {
        attempts.count = 0;
        attempts.lockUntil = null;
        localLockouts[flatKey] = attempts;
        apiStorage.setItem('gatepass_flat_lockouts', JSON.stringify(localLockouts));
      }

      const visitor = list[visitorIndex];
      if (visitor.status === 'Checked In' || visitor.status === 'Checked Out') {
        throw new Error('This passcode has already been used.');
      }

      const createdTime = new Date(visitor.createdAt);
      if (Date.now() - createdTime.getTime() > 24 * 60 * 60 * 1000) {
        throw new Error('This passcode has expired.');
      }

      localLockouts[flatKey] = { count: 0, lockUntil: null };
      apiStorage.setItem('gatepass_flat_lockouts', JSON.stringify(localLockouts));

      visitor.status = 'Checked In';
      visitor.checkedInAt = new Date().toISOString();
      list[visitorIndex] = visitor;
      saveLocalVisitors(list);

      addLocalNotification({
        recipient: visitor.flatNo,
        title: 'Visitor Checked In',
        message: `${visitor.name} (${visitor.type}) has checked in to your flat.`,
        type: 'visitor_checkin'
      });

      return visitor;
    }
  },
  delete: async (id) => {
    try {
      const response = await axios.delete(`${VISITOR_API_BASE_URL}/${id}`);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      console.warn('Backend offline, deleting visitor from LocalStorage:', error.message);
      const list = getLocalVisitors();
      const index = list.findIndex(v => v._id === id);
      if (index !== -1) {
        if (['Approved', 'Checked In', 'Checked Out'].includes(list[index].status)) {
          throw new Error('Approved or checked-in/out visitor records cannot be removed');
        }
        list.splice(index, 1);
        saveLocalVisitors(list);
        return { message: 'Visitor removed successfully' };
      }
      throw new Error('Visitor not found in local storage');
    }
  },
  exportCSV: async () => {
    try {
      const response = await axios.get(`${VISITOR_API_BASE_URL}/export`, {
        responseType: 'blob'
      });
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'visitors_log.csv');
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      const list = getLocalVisitors();
      let csv = 'Name,Type,Mobile,Flat Number,Status,Purpose,Vehicle Number,Passcode,Checked In,Checked Out,Created At\n';
      list.forEach(v => {
        csv += `"${v.name}","${v.type}","${v.mobile}","${v.flatNo}","${v.status}","${v.purpose || ''}","${v.vehicleNumber || ''}","[MASKED]","${v.checkedInAt || ''}","${v.checkedOutAt || ''}","${v.createdAt || ''}"\n`;
      });
      const blob = new Blob([csv], { type: 'text/csv' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'visitors_log.csv');
      document.body.appendChild(link);
      link.click();
      link.remove();
    }
  },
  toggleLockdown: async (lockdown) => {
    try {
      const response = await axios.post(`${VISITOR_API_BASE_URL}/system/lockdown`, { lockdown });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      apiStorage.setItem('gatepass_lockdown_offline', lockdown ? 'true' : 'false');
      return { lockdown };
    }
  },
  getLockdownStatus: async () => {
    try {
      const response = await axios.get(`${VISITOR_API_BASE_URL}/system/lockdown`);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      const isLockdown = apiStorage.getItem('gatepass_lockdown_offline') === 'true';
      return { lockdown: isLockdown };
    }
  },
  addBlocklist: async (mobile, reason) => {
    try {
      const response = await axios.post(`${VISITOR_API_BASE_URL}/blocklist`, { mobile, reason });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      const list = JSON.parse(apiStorage.getItem('gatepass_blocklist_offline') || '[]');
      if (!list.some(b => b.mobile === mobile)) {
        list.push({ mobile, reason, createdAt: new Date().toISOString() });
        apiStorage.setItem('gatepass_blocklist_offline', JSON.stringify(list));
      }
      return { mobile, reason };
    }
  },
  getBlocklist: async () => {
    try {
      const response = await axios.get(`${VISITOR_API_BASE_URL}/blocklist`);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      return JSON.parse(apiStorage.getItem('gatepass_blocklist_offline') || '[]');
    }
  },
  removeBlocklist: async (mobile) => {
    try {
      const response = await axios.delete(`${VISITOR_API_BASE_URL}/blocklist/${mobile}`);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      if (error.response) {
        throw new Error(error.response.data.message || 'Server error');
      }
      let list = JSON.parse(apiStorage.getItem('gatepass_blocklist_offline') || '[]');
      list = list.filter(b => b.mobile !== mobile);
      apiStorage.setItem('gatepass_blocklist_offline', JSON.stringify(list));
      return { message: 'Mobile number removed from blocklist.' };
    }
  }
};

const POST_API_BASE_URL = apiEndpoint('posts');

const getLocalPosts = () => {
  const local = apiStorage.getItem('gatepass_posts');
  if (!local) return [];
  return JSON.parse(local);
};

const saveLocalPosts = (posts) => {
  apiStorage.setItem('gatepass_posts', JSON.stringify(posts));
};

export const postApi = {
  getAll: async () => {
    try {
      return await fetchCollection(axios, POST_API_BASE_URL, 'posts');
    } catch (error) {
      requireDemoFallback(error);
      console.warn('Backend offline, using LocalStorage fallback for posts:', error.message);
      return getLocalPosts().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }
  },
  create: async (title, description, category) => {
    try {
      const response = await axios.post(POST_API_BASE_URL, { title, description, category });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      console.warn('Backend offline, saving post to LocalStorage:', error.message);
      const list = getLocalPosts();
      let authorName = 'System Admin';
      let flatNo = 'Admin';
      const { role, residentId: resId } = getUserInfo();
      if (role === 'resident' && resId) {
        const residentsList = getLocalResidents();
        const resident = residentsList.find(r => r._id === resId);
        if (resident) {
          authorName = resident.name;
          flatNo = resident.flatNo;
        }
      }
      const newPost = {
        title,
        description,
        category: category || 'General',
        authorName,
        flatNo,
        _id: 'mock-post-' + Math.random().toString(36).substr(2, 9),
        createdAt: new Date().toISOString()
      };
      list.push(newPost);
      saveLocalPosts(list);
      addLocalNotification({
        recipient: 'all',
        title: 'New Community Announcement',
        message: `${newPost.authorName} (Flat ${newPost.flatNo}) posted: "${newPost.title}"`,
        type: 'community'
      });
      return newPost;
    }
  },
  addComment: async (id, text) => {
    try {
      const response = await axios.post(`${POST_API_BASE_URL}/${id}/comments`, { text });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      console.warn('Backend offline, adding comment in LocalStorage:', error.message);
      const list = getLocalPosts();
      const index = list.findIndex(p => p._id === id);
      if (index !== -1) {
        if (!list[index].comments) {
          list[index].comments = [];
        }
        let authorName = 'System Admin';
        let flatNo = 'Admin';
        const { role, residentId: resId } = getUserInfo();
        if (role === 'resident' && resId) {
          const residentsList = getLocalResidents();
          const resident = residentsList.find(r => r._id === resId);
          if (resident) {
            authorName = resident.name;
            flatNo = resident.flatNo;
          }
        }
        const newComment = {
          text,
          authorName,
          flatNo,
          _id: 'mock-comment-' + Math.random().toString(36).substr(2, 9),
          createdAt: new Date().toISOString()
        };
        list[index].comments.push(newComment);
        saveLocalPosts(list);
        const isSystemAdmin = flatNo === 'Admin' || authorName === 'System Admin' || authorName === 'System Administrator';
        addLocalNotification({
          recipient: isSystemAdmin ? 'all' : 'admin',
          title: isSystemAdmin ? 'Admin Commented on Post' : 'New Comment on Post',
          message: `${authorName} (${flatNo}): "${text}" on post "${list[index].title}"`,
          type: 'community'
        });
        return list[index];
      }
      throw new Error('Post not found in local storage');
    }
  },
  delete: async (id) => {
    try {
      const response = await axios.delete(`${POST_API_BASE_URL}/${id}`);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      console.warn('Backend offline, deleting post locally:', error.message);
      const list = getLocalPosts();
      const filtered = list.filter(p => p._id !== id);
      saveLocalPosts(filtered);
      return { message: 'Post deleted successfully' };
    }
  }
};

const NOTIF_API_BASE_URL = apiEndpoint('notifications');

export const notificationApi = {
  getAll: async (role, flatNo) => {
    try {
      const response = await axios.get(NOTIF_API_BASE_URL, {
        params: { role, flatNo }
      });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      console.warn('Backend offline, using LocalStorage fallback for notifications:', error.message);
      const list = JSON.parse(apiStorage.getItem('gatepass_notifications') || '[]');
      const recipientValue = role === 'admin' ? 'admin' : flatNo;
      return list.filter(n => n.recipient === 'all' || n.recipient === recipientValue)
                 .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }
  },
  markAsRead: async (id) => {
    try {
      const response = await axios.put(`${NOTIF_API_BASE_URL}/${id}/read`);
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      console.warn('Backend offline, marking notification read in LocalStorage:', error.message);
      const list = JSON.parse(apiStorage.getItem('gatepass_notifications') || '[]');
      const index = list.findIndex(n => n._id === id);
      if (index !== -1) {
        list[index].isRead = true;
        apiStorage.setItem('gatepass_notifications', JSON.stringify(list));
        return list[index];
      }
      throw new Error('Notification not found');
    }
  },
  clearAll: async (role, flatNo) => {
    try {
      await axios.delete(NOTIF_API_BASE_URL, {
        params: { role, flatNo }
      });
      return { message: 'Notifications cleared successfully' };
    } catch (error) {
      requireDemoFallback(error);
      console.warn('Backend offline, clearing notifications in LocalStorage:', error.message);
      const list = JSON.parse(apiStorage.getItem('gatepass_notifications') || '[]');
      const filtered = list.filter(n => {
        if (role === 'admin') {
          return n.recipient !== 'admin';
        } else {
          return n.recipient !== flatNo;
        }
      });
      apiStorage.setItem('gatepass_notifications', JSON.stringify(filtered));
      return { message: 'Notifications cleared successfully' };
    }
  },
  createBroadcast: async (title, message) => {
    try {
      const response = await axios.post(NOTIF_API_BASE_URL, {
        recipient: 'all',
        title,
        message,
        type: 'admin_broadcast'
      });
      return response.data;
    } catch (error) {
      requireDemoFallback(error);
      console.warn('Backend offline, broadcasting in LocalStorage:', error.message);
      return addLocalNotification({
        recipient: 'all',
        title,
        message,
        type: 'admin_broadcast'
      });
    }
  }
};
