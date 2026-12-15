import { useEffect, useState } from 'react'
import smiley from '../../assets/images/ico-profile.png'
import { imageUrl } from '../../lib/media'

/**
 * A person's round picture: their avatar, or the smiley face when there is
 * none. The one rule for avatars everywhere.
 *
 *   url        the avatar image, if any: a full web address (Google,
 *              Supabase Storage) or a backend path such as /uploads/x.png
 *   className  size and border (e.g. 'h-9 w-9')
 */
export default function Avatar({ url, className = 'h-9 w-9', alt = '' }) {
  // A picture that fails to load (a Google link that expired, a missing
  // file) shows the smiley, never a broken image (December 15, 2026).
  const [failed, setFailed] = useState(false)
  useEffect(() => { setFailed(false) }, [url])
  return (
    <span className={`ed-avatar inline-flex shrink-0 items-center justify-center ${className}`}>
      {url && !failed
        ? <img src={imageUrl(url)} alt={alt} referrerPolicy="no-referrer" onError={() => setFailed(true)} className="h-full w-full object-cover" />
        : <img src={smiley} alt={alt} className="h-[70%] w-[70%] object-contain" />}
    </span>
  )
}
