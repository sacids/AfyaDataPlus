import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import SelectOneField from './SelectOne';   // existing component
import SelectMultiple from './SelectMultiple';
import { loadDbOptions } from '../../../lib/form/dbOptions';
import { useFormStore } from '../../../store/useFormStore';

export default function SelectMultipleDbField({ element, globalValue }) {
  const [options, setOptions] = useState([]);
  const [loading, setLoading] = useState(true);

  // Re-load when the fields this one filters on change
  const filterDeps = element._db?.filter?.match(/\$\{(\w+)\}/g) || [];
  const depValues = useFormStore(
    s => filterDeps.map(d => s.formData[d.replace(/[${}]/g, '')]).join('|')
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadDbOptions(element).then(opts => {
      if (!cancelled) { setOptions(opts); setLoading(false); }
    });
    return () => { cancelled = true; };
  }, [element.name, depValues]);

  if (loading) return <ActivityIndicator />;

  // Feed the resolved options through the existing widget
  return <SelectMultiple element={{ ...element, options }} globalValue={globalValue} />;
}