class MemberDirectoryError extends Error {}

function directoryError(message) {
  return new MemberDirectoryError(message);
}

function normalizeMemberInput(input) {
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  const email = typeof input?.email === 'string' ? input.email.trim() : '';

  if (!name || name.length > 120) {
    throw directoryError('Enter a name between 1 and 120 characters.');
  }
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw directoryError('Enter a valid email address.');
  }
  if (typeof input?.active !== 'boolean') {
    throw directoryError('Select whether the member is active.');
  }

  return { name, email, active: input.active };
}

class MemberDirectoryService {
  constructor(firebaseServices, firebaseSdk, authService) {
    this.firebaseServices = firebaseServices;
    this.firebaseSdk = firebaseSdk;
    this.authService = authService;
  }

  requireAuthorizedAdmin() {
    const uid = this.authService?.user?.uid;
    const currentUid = this.firebaseServices?.auth?.currentUser?.uid;
    if (this.authService?.status !== 'authorized' || !uid || currentUid !== uid) {
      throw directoryError('Your Club Admin session is no longer active. Sign in again.');
    }

    if (!this.firebaseServices?.status?.firestore || !this.firebaseServices.firestore) {
      throw directoryError('The member directory is unavailable because Firestore did not initialize.');
    }

    if (!this.firebaseServices.clubId || typeof this.firebaseServices.clubId !== 'string') {
      throw directoryError('The club configuration is unavailable. Contact the platform administrator.');
    }

    return uid;
  }

  collectionReference() {
    this.requireAuthorizedAdmin();
    return this.firebaseServices.firestore
      .collection('clubs')
      .doc(this.firebaseServices.clubId)
      .collection('members');
  }

  serverTimestamp() {
    const createTimestamp = this.firebaseSdk?.firestore?.FieldValue?.serverTimestamp;
    if (typeof createTimestamp !== 'function') {
      throw directoryError('Firestore timestamps are unavailable. Try again later.');
    }
    return createTimestamp();
  }

  parseSnapshot(snapshot) {
    const member = snapshot.data();
    if (!member || typeof member.name !== 'string' || !member.name.trim()
        || typeof member.email !== 'string'
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member.email)
        || typeof member.active !== 'boolean'
        || !member.createdAt || !member.updatedAt) {
      throw directoryError('The member directory contains an invalid record. Contact a Club Admin.');
    }
    return {
      id: snapshot.id,
      name: member.name,
      email: member.email,
      active: member.active,
    };
  }

  userFacingError(error, operation) {
    if (error instanceof MemberDirectoryError) return error;

    const messages = {
      unauthenticated: 'Your sign-in session has expired. Sign in again.',
      'permission-denied': 'You are not authorized to access this club member directory.',
      'auth/invalid-user-token': 'Your sign-in session has expired. Sign in again.',
      'auth/user-token-expired': 'Your sign-in session has expired. Sign in again.',
      unavailable: 'Could not connect to Firestore. Check your connection and try again.',
      'deadline-exceeded': 'The request took too long. Check your connection and try again.',
      'network-request-failed': 'Could not connect to Firestore. Check your connection and try again.',
    };
    const code = typeof error?.code === 'string'
      ? error.code.replace(/^firestore\//, '')
      : '';
    const message = messages[code] || messages[error?.code]
      || `Could not ${operation} the member directory. Please try again.`;
    console.error(`[Member directory] Could not ${operation} members.`, error);
    return new Error(message);
  }

  async listMembers() {
    try {
      const uid = this.requireAuthorizedAdmin();
      const snapshot = await this.collectionReference().get();
      if (this.requireAuthorizedAdmin() !== uid) {
        throw new Error('Your Club Admin session is no longer active. Sign in again.');
      }
      return snapshot.docs.map((document) => this.parseSnapshot(document));
    } catch (error) {
      throw this.userFacingError(error, 'load');
    }
  }

  async ensureUniqueEmail(email, excludedId = null) {
    const snapshot = await this.collectionReference().get();
    const duplicate = snapshot.docs.some((document) => {
      if (document.id === excludedId) return false;
      const member = document.data();
      return typeof member.email === 'string'
        && member.email.trim().toLowerCase() === email.toLowerCase();
    });
    if (duplicate) {
      throw directoryError('A member with this email address already exists in this club.');
    }
  }

  async addMember(input) {
    try {
      const member = normalizeMemberInput(input);
      this.requireAuthorizedAdmin();
      const collection = this.collectionReference();
      await this.ensureUniqueEmail(member.email);
      this.requireAuthorizedAdmin();
      const timestamp = this.serverTimestamp();
      const reference = await collection.add({
        ...member,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      return { id: reference.id, ...member };
    } catch (error) {
      throw this.userFacingError(error, 'save');
    }
  }

  async updateMember(id, input) {
    try {
      const member = normalizeMemberInput(input);
      if (typeof id !== 'string' || !id || id.includes('/')) {
        throw directoryError('Select a valid member to update.');
      }
      this.requireAuthorizedAdmin();
      const collection = this.collectionReference();
      await this.ensureUniqueEmail(member.email, id);
      this.requireAuthorizedAdmin();
      await collection.doc(id).update({
        ...member,
        updatedAt: this.serverTimestamp(),
      });
      return { id, ...member };
    } catch (error) {
      throw this.userFacingError(error, 'update');
    }
  }
}

const memberService = new MemberDirectoryService(
  window.firebaseServices,
  window.firebase,
  window.adminAuth
);
