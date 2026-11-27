'use client';

import { useState } from 'react';
import { toast } from 'react-toastify';
import { post, getErrorMessage } from '@/lib/api/client';
import { EP } from '@/lib/api/endpoints';

/**
 * Join a live class as a student: records attendance on the server, then opens the meeting link in a new tab.
 * Returns { join(liveClass), joiningId }.
 */
export function useJoinLiveClass() {
  const [joiningId, setJoiningId] = useState(null);

  const join = async (lc) => {
    // Open the tab synchronously (inside the click) so pop-up blockers allow it.
    const tab = window.open('', '_blank');
    setJoiningId(lc.id);
    try {
      const res = await post(EP.student.liveClassJoin(lc.id));
      if (tab) tab.location.href = res.data.join_url;
      else window.location.href = res.data.join_url;
    } catch (err) {
      tab?.close();
      toast.error(getErrorMessage(err));
    } finally {
      setJoiningId(null);
    }
  };

  return { join, joiningId };
}
