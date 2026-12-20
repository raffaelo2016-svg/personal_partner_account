import {useQuery} from '@tanstack/react-query';
import {Link,useParams} from 'react-router';
import api from '../api/client';
import {useAuthStore} from '../store/authStore';
import {admin,type Person} from './shared';
import {Workspace} from './Workspace';

export default function PersonCard(){
 const {id}=useParams();
 const userId=useAuthStore(s=>s.user?.id);
 const data=useQuery({queryKey:['individual',userId,id],queryFn:async()=>(await api.get<Person>(admin+'/'+id)).data,refetchInterval:20000,gcTime:0});
 if(data.isError)return <p>Запись недоступна. <Link to={admin}>К списку</Link></p>;
 if(!data.data)return <p>Загрузка…</p>;
 return <Workspace key={id} p={data.data} staff update={()=>data.refetch()}/>;
}
